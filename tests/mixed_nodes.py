"""Run against the current Docker image and an unmodified legacy Agent script."""
import copy
import os
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from ai_panel import __version__
from ai_panel.config import DEFAULT_CONFIG
from ai_panel.daemon import MonitorDaemon
from ai_panel.web import hash_password


def wait(check, description, timeout=40):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if check():
            return
        time.sleep(.2)
    raise AssertionError("Timed out waiting for " + description)


def exercise(daemon, network, capture):
    web = daemon.web_server
    hub = web.hub
    nodes = {"legacy": "0.3.39", "first": __version__, "second": __version__}
    wait(lambda: {n["node_id"]: n["version"] for n in hub.list_nodes() if n["online"]} == nodes
         and all(hub.remote_pane(n, "%0") for n in nodes), "three Agent heartbeats")
    marker = "probe-" + secrets.token_hex(6)
    rejected = daemon.router.commands.remote_send("legacy", dict(target="%0", text=marker, queue=True), "ci")
    assert not rejected["ok"] and "升级" in rejected["error"] and not daemon.store.list_queue()
    assert not hub.remote_pane("legacy", "%0")["can_deliver"]
    print("Legacy queue rejected without sending, connected versions", nodes, flush=True)

    def target(node):
        pane = hub.remote_pane(node, "%0")
        assert pane["status"] in ("idle", "done") and pane["can_deliver"], pane["status"]
        return dict(node=node, target="%0", instance=pane["instance"])

    first = target("first")
    task = web.tasks.execute("ci", dict(action="create", project="fixture", title="Handoff",
                                        steps=[dict(first, prompt=marker)]))

    def current():
        return daemon.store.get_task("ci", task["id"])

    def act(action, **kwargs):
        return web.tasks.execute("ci", dict(action=action, id=task["id"], revision=current()["revision"], **kwargs))

    network("disconnect")
    wait(lambda: not hub.is_online("first"), "heartbeat expiry")
    act("start")
    wait(lambda: current()["state"] == "paused", "offline pause")
    assert current()["steps"][0]["state"] == "offline"
    act("handoff", step=1, checked=True, **target("second"))
    act("start")
    wait(lambda: current()["state"] == "paused", "operator confirmation after terminal echo")
    step = current()["steps"][0]
    assert [r["node"] for r in step["runs"]] == ["first", "second"]
    assert step["state"] == "unknown" and marker in step["runs"][-1]["summary"], step
    assert capture("second").count(marker) == 1
    assert act("confirm", step=1, summary="Verified one terminal receipt")["state"] == "done"

    network("connect")
    wait(lambda: hub.is_online("first") and hub.remote_pane("first", "%0")
         and not hub.remote_pane("first", "%0").get("stale"), "restored heartbeat")
    assert first == target("first")
    assert all(hub.is_online(n) for n in nodes)
    assert [capture(n).count(marker) for n in nodes] == [0, 0, 1]
    print("Offline pause, handoff, confirmation, reconnect and no replay verified", flush=True)

    # Use the same pane id on two machines and verify the actual terminal receipts.
    spec = dict(project="fixture", title="DAG", parallel=2,
                nodes=[dict(first, key="source", prompt="inspect-"+marker),
                       dict(target("second"), key="sink", prompt="join-"+marker)],
                edges=[{"from": "source", "to": "sink", "share": "summary"}])
    report = web.tasks.execute("ci", dict(spec, action="validate"))
    assert not report["errors"] and report["transfers"][0]["cross_node"]
    task = web.tasks.execute("ci", dict(spec, action="save_draft"))
    act("start")
    wait(lambda: current()["state"] == "paused", "unknown terminal-only source result")
    source = current()["steps"][0]
    assert source["state"] == "unknown"
    act("confirm", step=1, attempt=source["runs"][-1]["id"], summary="version-verified")
    act("start")
    sink = current()["steps"][1]
    assert sink["state"] == "approval" and "version-verified" in sink["preview"]["prompt"]
    assert "join-"+marker not in capture("second")
    act("approve", step=2)
    act("start")
    wait(lambda: current()["state"] == "paused", "unknown terminal-only sink result")
    sink = current()["steps"][1]
    assert sink["state"] == "unknown"
    assert capture("second").count("join-"+marker) == 1 and "version-verified" in capture("second")
    assert "inspect-"+marker not in capture("second")
    assert "join-"+marker not in capture("first") and marker not in capture("legacy")
    act("confirm", step=2, attempt=sink["runs"][-1]["id"], summary="checked sink receipt")
    assert current()["state"] == "done"
    print("DAG cross-node approval and selected result transfer verified", flush=True)


def server(host):
    cfg = copy.deepcopy(DEFAULT_CONFIG)
    cfg["notifiers"] = {}
    cfg["web"].update(enabled=True, host=host, port=0, password_hash=hash_password(secrets.token_hex(16)),
                      agent_token=secrets.token_urlsafe(24))
    daemon = MonitorDaemon(cfg)
    daemon.web_server.hub.offline_after_sec = 5
    daemon.web_server.start()
    return daemon


def docker(*args, **kwargs):
    return subprocess.check_output(["docker", *args], text=True, timeout=45, **kwargs).strip()


def run(legacy):
    bridge = "muxdesk-" + secrets.token_hex(6)
    containers = {}
    daemon = None
    docker("network", "create", bridge)
    try:
        host = docker("network", "inspect", "-f", "{{(index .IPAM.Config 0).Gateway}}", bridge)
        daemon = server(host)
        web = daemon.web_server
        for node in ("legacy", "first", "second"):
            agent = legacy if node == "legacy" else Path("scripts/ai_panel_agent.py").resolve()
            env = dict(os.environ, AI_PANEL_NODE=node, AI_PANEL_TOKEN=web.agent_token,
                       AI_PANEL_HUB="http://%s:%s" % web._server.server_address)
            # A numbered echo stands in for inference. Only test-owned tmux
            # sessions receive a marker, with no model credentials or tools.
            containers[node] = docker(
                "run", "-d", "--network", bridge, "-v", str(agent) + ":/agent.py:ro",
                "-e", "AI_PANEL_NODE", "-e", "AI_PANEL_HUB", "-e", "AI_PANEL_TOKEN",
                "muxdesk-ci", "sh", "-ec", "cp /bin/cat /tmp/codex; "
                "tmux -f /dev/null new-session -d -s fixture 'stty -echo; exec /tmp/codex -n'; "
                "exec python3 /agent.py --interval 1", env=env)
        exercise(daemon, lambda op: docker("network", op, bridge, containers["first"]),
                 lambda n: docker("exec", containers[n], "tmux", "capture-pane", "-p", "-t", "%0"))
    finally:
        for cid in containers.values():
            subprocess.run(["docker", "rm", "-fv", cid], check=False)
        if daemon:
            daemon.web_server.stop()
            daemon.store.close()
        docker("network", "rm", bridge)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["AI_PANEL_HOME"] = tmp
        run(Path(sys.argv[1]).resolve(strict=True))
