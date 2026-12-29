"""Include the source distribution's standalone assets in wheel installations."""
from pathlib import Path

from setuptools import setup
from setuptools.command.build_py import build_py


class BuildWithResources(build_py):
    def run(self):
        super().run()
        for name in ("config.example.json", "scripts/ai_panel_agent.py"):
            dest = Path(self.build_lib, "ai_panel", "resources", name)
            self.mkpath(str(dest.parent))
            self.copy_file(name, str(dest))


setup(cmdclass={"build_py": BuildWithResources})
