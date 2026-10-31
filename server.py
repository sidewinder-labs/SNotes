import http.server
import socketserver
import sys
import os

PORT = 8085

class SafeMimeHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Disable caching for developer convenience
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def guess_type(self, path):
        """
        Override guess_type to prevent Python from querying system mime.types configuration,
        which triggers Permission Errors in sandboxed snap environments.
        """
        _, ext = os.path.splitext(path.lower())
        mimes = {
            '.html': 'text/html; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.js': 'application/javascript; charset=utf-8',
            '.svg': 'image/svg+xml',
            '.json': 'application/json; charset=utf-8',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.ico': 'image/x-icon'
        }
        return mimes.get(ext, 'application/octet-stream')

if __name__ == '__main__':
    # Change working directory to this script's directory so it serves the correct files
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    
    # Allow port overrides from command line
    port = int(sys.argv[1]) if len(sys.argv) > 1 else PORT
    
    # Enable reuse of the socket
    socketserver.TCPServer.allow_reuse_address = True
    
    with socketserver.TCPServer(("", port), SafeMimeHTTPRequestHandler) as httpd:
        print(f"FlowNotes server running at: http://localhost:{port}/", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server.")
            httpd.server_close()
