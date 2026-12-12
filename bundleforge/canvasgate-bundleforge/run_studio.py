"""Open this vault in CanvasGate Studio without seeding unrelated demo workflows."""

import argparse
from pathlib import Path
import sys

VAULT = Path(__file__).resolve().parent
LOCAL_ENGINE = VAULT.parent / ".bundleforge" / "CanvasGate"
if (LOCAL_ENGINE / "canvasgate").is_dir():
    sys.path.insert(0, str(LOCAL_ENGINE))

from canvasgate.web import StudioServer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8875)
    options = parser.parse_args()
    with StudioServer(("127.0.0.1", options.port), VAULT, seed_demo=False) as server:
        print(f"CanvasGate Studio: http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.studio.pool.shutdown(wait=False, cancel_futures=True)


if __name__ == "__main__":
    main()
