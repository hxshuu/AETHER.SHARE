const express = require('express');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

let filesStore = new Map();
let expiredHistory = [];

function cleanupExpired() {
    const now = Date.now();
    for (const [id, file] of filesStore) {
        if (file.expiresAt && file.expiresAt < now) {
            expiredHistory.push({
                id: file.id,
                filename: file.originalName,
                size: file.size,
                expiredAt: now,
                reason: 'time'
            });
            filesStore.delete(id);
        }
    }
    if (expiredHistory.length > 50) {
        expiredHistory = expiredHistory.slice(-50);
    }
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
            cb(new Error('Invalid file type'), false);
        }
    }
});

app.use(express.json());
app.use(express.static('public'));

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
        createdAt: Date.now(),
        expiresAt: Date.now() + (20 * 60 * 1000)
    };

    filesStore.set(fileId, fileData);

    res.json({
        success: true,
        fileId: fileId,
        filename: fileData.originalName,
        size: fileData.size,
        downloadUrl: '/download/' + fileId
    });
});

app.get('/files', (req, res) => {
    const active = Array.from(filesStore.values()).map(f => ({
        id: f.id,
        filename: f.originalName,
        size: f.size,
        createdAt: f.createdAt,
        expiresAt: f.expiresAt
    }));
    res.json({ active, expired: expiredHistory });
});

app.get('/download/:id', (req, res) => {
    const fileId = req.params.id;
    const fileData = filesStore.get(fileId);

    if (!fileData) {
        return res.status(404).send('<!DOCTYPE html><html><head><title>404 - File Not Found</title><style>body{background:#0a0a0f;color:#ef4444;font-family:monospace;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center}h1{font-size:2rem;margin-bottom:10px}p{color:#71717a}</style></head><body><h1>FILE NOT FOUND</h1><p>This file has expired or was already downloaded.</p></body></html>');
    }

    if (fileData.expiresAt && fileData.expiresAt < Date.now()) {
        expiredHistory.push({
            id: fileData.id,
            filename: fileData.originalName,
            size: fileData.size,
            expiredAt: Date.now(),
            reason: 'time'
        });
        filesStore.delete(fileId);
        return res.status(410).send('<!DOCTYPE html><html><head><title>410 - Expired</title><style>body{background:#0a0a0f;color:#ef4444;font-family:monospace;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center}h1{font-size:2rem;margin-bottom:10px}p{color:#71717a}</style></head><body><h1>TIME EXPIRED</h1><p>The transfer window has closed.</p></body></html>');
    }

    res.setHeader('Content-Type', fileData.mimeType);
    res.setHeader('Content-Disposition', 'attachment; filename="' + fileData.originalName + '"');

    expiredHistory.push({
        id: fileData.id,
        filename: fileData.originalName,
        size: fileData.size,
        expiredAt: Date.now(),
        reason: 'downloaded'
    });
    filesStore.delete(fileId);

    res.send(fileData.buffer);
});

app.delete('/file/:id', (req, res) => {
    const fileId = req.params.id;
    if (filesStore.delete(fileId)) {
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
    console.log('Ghost-Share running on http://localhost:' + PORT);
});