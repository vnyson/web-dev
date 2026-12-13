const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'sites', 'tennis-stringing', 'dist');
const port = 8080;

const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

http
  .createServer((req, res) => {
    // Strip query string to get the actual path
    const urlPath = req.url.split('?')[0];
    const relativePath = decodeURIComponent(urlPath).replace(/^\/+/, '');
    let filePath = path.join(root, relativePath || 'index.html');

    if (!path.extname(filePath)) {
      const directoryIndex = path.join(filePath, 'index.html');
      if (fs.existsSync(directoryIndex)) filePath = directoryIndex;
    }

    try {
      const content = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  })
  .listen(port, () => {
    console.log(`Test server running on http://localhost:${port}`);
  });
