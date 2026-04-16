const express = require('express');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

const FILE_STORE_PATH = path.join(__dirname, 'filestore.json');

// Load persisted files from disk
let filesStore = new Map();
if (fs.existsSync(FILE_STORE_PATH)) {
    try {
        const data = JSON.parse(fs.readFileSync(FILE_STORE_PATH, 'utf8'));
        filesStore = new Map(
            Object.entries(data).map(([id, f]) => [
                id,
                {
                    ...f,
                    buffer: Buffer.from(f.buffer, 'base64')
                }
            ])
        );
        console.log(`Loaded ${filesStore.size} files from disk`);
    } catch (e) {
        console.error('Failed to load filestore:', e.message);
    }
}

// Clean up expired files (called on every request)
function cleanupExpired() {
    const now = Date.now();
    let deleted = 0;
    for (const [id, file] of filesStore) {
        if (file.expiresAt && file.expiresAt < now) {
            filesStore.delete(id);
            deleted++;
        }
    }
    if (deleted > 0) {
        console.log(`Cleaned up ${deleted} expired files`);
        saveFiles();
    }
}
let saveTimeout;
function saveFiles() {
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
        try {
            const serializable = Object.fromEntries(
                [...filesStore.entries()].map(([id, f]) => [
                    id,
                    {
                        originalName: f.originalName,
                        mimeType: f.mimeType,
                        size: f.size,
                        buffer: f.buffer.toString('base64'),
                        downloadsRemaining: f.downloadsRemaining,
                        createdAt: f.createdAt,
                        expiresAt: f.expiresAt
                    }
                ])
            );
            fs.writeFileSync(FILE_STORE_PATH, JSON.stringify(serializable));
        } catch (e) {
            console.error('Failed to save filestore:', e.message);
        }
    }, 500);
}

const storage = multer.memoryStorage();
const upload = multer({
    storage: storage,
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowedTypes = [
            'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
            'application/pdf', 'text/plain', 'text/html', 'text/css', 'application/json', 'application/xml', 'text/xml',
            'application/javascript', 'text/javascript', 'application/typescript',
            'application/zip', 'application/x-rar-compressed', 'application/x-7z-compressed', 'application/gzip', 'application/x-tar',
            'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/aac', 'audio/webm',
            'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime', 'video/x-msvideo', 'video/x-matroska',
            'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'application/rtf', 'application/x-httpd-php', 'text/markdown',
            // Generic binary for archives that might have generic MIME
            'application/octet-stream', 'application/x-msdownload'
        ];

        const allowedExtensions = [
            '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg',
            '.pdf', '.txt', '.html', '.css', '.js', '.json', '.xml',
            '.zip', '.rar', '.7z', '.gz', '.tar', '.bz2',
            '.mp3', '.wav', '.ogg', '.flac', '.aac', '.webm',
            '.mp4', '.mov', '.avi', '.mkv', '.webm', '.ogg',
            '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
            '.rtf', '.md', '.php', '.sh', '.py', '.java', '.c', '.cpp', '.h', '.cs'
        ];

        const ext = path.extname(file.originalname).toLowerCase();

        if (allowedTypes.includes(file.mimetype) || allowedExtensions.includes(ext)) {
            cb(null, true);
        } else {
            console.log('Rejected file:', file.originalname, 'mimetype:', file.mimetype, 'ext:', ext);
            cb(new Error('Invalid file type'), false);
        }
         }
    });

app.use(express.json());
app.use(express.static('public'));

// Middleware to clean expired files on every request
app.use((req, res, next) => {
    cleanupExpired();
    next();
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.post('/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }

    if (filesStore.size >= 100) {
        return res.status(503).json({ error: 'Server memory full. Try again later.' });
    }

    const fileId = uuidv4();
    const fileData = {
        id: fileId,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
        buffer: req.file.buffer,
        downloadsRemaining: 1,
        createdAt: Date.now(),
        expiresAt: Date.now() + (20 * 60 * 1000) // 20 minutes
    };

    filesStore.set(fileId, fileData);
    saveFiles();

    res.json({
        success: true,
        fileId: fileId,
        filename: fileData.originalName,
        size: fileData.size,
        downloadUrl: `/download/${fileId}`
    });
});

app.get('/files', (req, res) => {
    const files = Array.from(filesStore.values()).map(f => ({
        id: f.id,
        filename: f.originalName,
        size: f.size,
        downloadsRemaining: f.downloadsRemaining,
        createdAt: f.createdAt,
        expiresAt: f.expiresAt
    }));
    res.json(files);
});

app.get('/download/:id', (req, res) => {
    const fileId = req.params.id;
    const fileData = filesStore.get(fileId);

    if (!fileData) {
        return res.status(404).send(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>404 - File Consumed</title>
                <style>
                    body { 
                        background: #0a0a0f; 
                        color: #ef4444; 
                        font-family: 'JetBrains Mono', monospace; 
                        display: flex; 
                        align-items: center; 
                        justify-content: center; 
                        height: 100vh; 
                        margin: 0;
                        text-align: center;
                    }
                    h1 { font-size: 2rem; margin-bottom: 10px; }
                    p { color: #71717a; font-size: 0.9rem; }
                </style>
            </head>
            <body>
                <div>
                    <h1>◈ FILE ALREADY CONSUMED</h1>
                    <p>Ephemeral data cannot be fetched twice.</p>
                    <p style="margin-top: 20px; font-family: monospace; font-size: 0.75rem;">
                        Transient Protocol v2.0
                    </p>
                </div>
            </body>
            </html>
        `);
    }

    // Decrement downloads and persist
    fileData.downloadsRemaining -= 1;
    saveFiles();

    res.setHeader('Content-Type', fileData.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileData.originalName}"`);
    res.send(fileData.buffer);
});

app.delete('/file/:id', (req, res) => {
    const fileId = req.params.id;
    if (filesStore.delete(fileId)) {
        saveFiles();
        res.json({ success: true });
    } else {
        res.status(404).json({ error: 'File not found' });
    }
});

app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'File too large (max 50MB)' });
        }
    }
    res.status(400).json({ error: err.message });
});

app.listen(PORT, () => {
    console.log(`Ghost-Share running on http://localhost:${PORT}`);
});