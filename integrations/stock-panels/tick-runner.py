"""Own backend lifetime follows its parent's pipe; retain upstream shutdown hooks."""
import os
import sys
import threading
from pathlib import Path

def main():
    root, data, port = sys.argv[1:]
    os.chdir(Path(root) / 'backend')
    sys.path.insert(0, os.getcwd())
    os.environ['DATA_DIR'] = data
    os.environ['PYTHONUTF8'] = '1'
    os.environ.pop('AUTH_PASSWORD', None)
    import uvicorn
    # NumPy's Windows extension initialization inspects standard input. A
    # concurrent blocking read of that pipe holds its IO lock and deadlocks
    # the import; load the application before starting the EOF watcher.
    from app.main import app

    server = uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=int(port), log_level='warning', timeout_graceful_shutdown=8))

    def parent_closed():
        # A buffered read holds stdin's Python IO lock while waiting. Use the
        # raw parent pipe so later native imports can still inspect stdin.
        while os.read(sys.stdin.fileno(), 4096):
            pass
        server.should_exit = True

    threading.Thread(target=parent_closed, daemon=True).start()
    server.run()

if __name__ == '__main__':
    main()
