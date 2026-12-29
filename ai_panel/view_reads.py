"""Share concurrent read-only Web view loads. Never cache mutations or failed reads."""
from concurrent.futures import Future
import threading


class ViewReads:
    def __init__(self):
        self.lock = threading.Lock()
        self.active = {}

    def read(self, key, load):
        with self.lock:
            request = self.active.get(key)
            owner = request is None
            if owner:
                request = self.active[key] = Future()
        if not owner:
            return request.result(timeout=20)
        try:
            data = load()
            request.set_result(data)
            return data
        except Exception as exc:
            request.set_exception(exc)
            raise
        finally:
            with self.lock:
                del self.active[key]
