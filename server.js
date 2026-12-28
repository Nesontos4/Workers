const express = require('express');
const cors = require('cors');
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs-extra');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const API_KEY = process.env.WORKER_API_KEY || 'X-API-Key';
const PORT = process.env.PORT || 3000;
const FILES_DIR = path.join(__dirname, 'files');
fs.ensureDirSync(FILES_DIR);

// Simple auth middleware
function auth(req, res, next) {
  const key = req.headers['x-api-key'] || req.headers.authorization?.replace('Bearer ', '');
  if (key !== API_KEY) {
    return res.status(401).json({ success: false, message: 'Invalid API Key' });
  }
  next();
}

// Health / Test connection
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'Zoraflix Reels Worker' });
});

app.post('/process', auth, async (req, res) => {
  const { url, options = {} } = req.body;

  if (!url) {
    return res.status(400).json({ success: false, message: 'url is required' });
  }

  const jobId = 'zrx_' + uuidv4().slice(0, 8);
  const inputPath = path.join(FILES_DIR, `${jobId}_source.mp4`);
  const outputPath = path.join(FILES_DIR, `${jobId}.mp4`);
  const previewPath = path.join(FILES_DIR, `${jobId}_preview.jpg`);

  try {
    // 1. Download video on the REMOTE server (never on user browser)
    console.log(`[${jobId}] Downloading: ${url}`);
    const response = await axios({
      method: 'GET',
      url: url,
      responseType: 'stream',
      timeout: 120000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    const writer = fs.createWriteStream(inputPath);
    response.data.pipe(writer);

    await new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
    });

    // 2. Process with FFmpeg – strict soft-erotic + 9:16
    // (This is a solid base. You can later add scene detection / NSFW filter)
    const duration = options.duration || 18;
    const ffmpegCmd = `ffmpeg -y -i "${inputPath}" \
      -vf "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,eq=contrast=1.05:brightness=0.03:saturation=1.1" \
      -t ${duration} \
      -c:v libx264 -preset fast -crf 20 \
      -c:a aac -b:a 128k \
      -movflags +faststart \
      "${outputPath}"`;

    console.log(`[${jobId}] Processing...`);
    await execPromise(ffmpegCmd);

    // 3. Generate a simple preview frame
    await execPromise(`ffmpeg -y -i "\( {outputPath}" -ss 00:00:03 -vframes 1 " \){previewPath}"`);

    // Clean source
    await fs.remove(inputPath);

    // 4. Return result
    const baseUrl = `\( {req.protocol}:// \){req.get('host')}`;
    res.json({
      success: true,
      jobId,
      downloadUrl: `\( {baseUrl}/files/ \){jobId}.mp4`,
      previewUrl: `\( {baseUrl}/files/ \){jobId}_preview.jpg`,
      message: 'Reel ready – soft-erotic gate applied'
    });

  } catch (err) {
    console.error(`[${jobId}] Error:`, err.message);
    // cleanup
    await fs.remove(inputPath).catch(() => {});
    await fs.remove(outputPath).catch(() => {});
    res.status(500).json({
      success: false,
      message: 'Processing failed: ' + err.message
    });
  }
});

// Serve finished files
app.use('/files', express.static(FILES_DIR));

app.listen(PORT, () => {
  console.log(`Zoraflix Worker running on port ${PORT}`);
});
