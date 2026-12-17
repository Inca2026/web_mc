const express = require('express');
const multer = require('multer');
const AdmZip = require('adm-zip');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const app = express();
const PORT = 8080;
const APP_DIR = path.join(__dirname, 'webcraft26');
const DIST_DIR = path.join(APP_DIR, 'dist');
const ASSETS_FLAG = path.join(APP_DIR, 'public', 'mc', '.ready');

const upload = multer({ dest: '/tmp/uploads/' });
let buildLogs = '';
let isBuilding = false;

// Check if assets have already been imported and built
function isReady() {
  return fs.existsSync(ASSETS_FLAG) && fs.existsSync(path.join(DIST_DIR, 'index.html'));
}

// Serve built game if ready
app.use((req, res, next) => {
  if (isReady() && !req.path.startsWith('/setup')) {
    return express.static(DIST_DIR)(req, res, next);
  }
  next();
});

// Setup / Upload UI
app.get(['/', '/setup'], (req, res) => {
  if (isReady() && req.path === '/') return res.sendFile(path.join(DIST_DIR, 'index.html'));
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>WebMC 26.2 — Server Setup</title>
      <style>
        body { background:#0d1117; color:#e6edf3; font-family:system-ui,sans-serif; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }
        .box { background:#161b22; border:1px solid #30363d; border-radius:14px; padding:32px; max-width:500px; width:90%; text-align:center; }
        h2 { color:#58a6ff; margin-top:0; }
        input[type=file] { margin:16px 0; padding:10px; background:#0d1117; border:1px solid #30363d; border-radius:8px; color:#fff; width:100%; }
        button { background:#238636; color:#fff; border:none; padding:12px 20px; border-radius:8px; font-weight:bold; cursor:pointer; width:100%; font-size:1rem; }
        button:hover { background:#2ea043; }
        pre { background:#0d1117; color:#8b949e; text-align:left; padding:12px; border-radius:8px; max-height:180px; overflow:auto; font-size:0.8rem; margin-top:16px; }
      </style>
    </head>
    <body>
      <div class="box">
        <h2>WebMC 26.2 — Upload Client .jar</h2>
        <p style="color:#8b949e;font-size:0.9rem;">Upload your Minecraft <b>26.2.jar</b> once. The server will extract the assets, build the game, and launch automatically.</p>
        <form id="uploadForm">
          <input type="file" id="jarFile" name="jar" accept=".jar,.zip" required />
          <button type="submit" id="btn">Upload & Deploy Game</button>
        </form>
        <pre id="logs">Waiting for 26.2.jar upload...</pre>
      </div>
      <script>
        const form = document.getElementById('uploadForm');
        const logs = document.getElementById('logs');
        const btn = document.getElementById('btn');

        form.onsubmit = async (e) => {
          e.preventDefault();
          btn.disabled = true;
          btn.textContent = 'Uploading & Building (takes ~30s)...';
          logs.textContent = 'Uploading .jar to server...\\n';
          const fd = new FormData();
          fd.append('jar', document.getElementById('jarFile').files[0]);
          const res = await fetch('/setup/upload', { method: 'POST', body: fd });
          if (!res.ok) { logs.textContent += await res.text(); btn.disabled = false; return; }
          const poll = setInterval(async () => {
            const st = await (await fetch('/setup/status')).json();
            logs.textContent = st.logs;
            logs.scrollTop = logs.scrollHeight;
            if (st.ready) {
              clearInterval(poll);
              logs.textContent += '\\nBuild complete! Launching game...';
              setTimeout(() => location.href = '/', 1000);
            }
          }, 1500);
        };
      </script>
    </body>
    </html>
  `);
});

app.get('/setup/status', (req, res) => {
  res.json({ ready: isReady(), building: isBuilding, logs: buildLogs });
});

app.post('/setup/upload', upload.single('jar'), (req, res) => {
  if (!req.file) return res.status(400).send('No file uploaded.');
  if (isBuilding) return res.status(409).send('Build already in progress.');

  isBuilding = true;
  buildLogs = 'Extracting assets/minecraft from uploaded .jar...\\n';
  res.send('Started');

  try {
    const zip = new AdmZip(req.file.path);
    const extractTarget = '/tmp/mc-extracted';
    fs.rmSync(extractTarget, { recursive: true, force: true });
    zip.extractAllTo(extractTarget, true);
    fs.unlinkSync(req.file.path);

    const mcAssetsPath = path.join(extractTarget, 'assets', 'minecraft');
    if (!fs.existsSync(mcAssetsPath)) {
      buildLogs += 'ERROR: Could not find assets/minecraft inside that .jar!\\n';
      isBuilding = false;
      return;
    }

    buildLogs += 'Running npm run assets && npm run build...\\n';
    const child = exec('npm run assets && npm run build', {
      cwd: APP_DIR,
      env: { ...process.env, MC_ASSETS: mcAssetsPath }
    });

    child.stdout.on('data', (d) => { buildLogs += d; });
    child.stderr.on('data', (d) => { buildLogs += d; });
    child.on('close', (code) => {
      isBuilding = false;
      if (code === 0) {
        fs.mkdirSync(path.dirname(ASSETS_FLAG), { recursive: true });
        fs.writeFileSync(ASSETS_FLAG, 'ok');
        buildLogs += '\\nSUCCESS! Ready to play.\\n';
      } else {
        buildLogs += `\\nBuild failed with exit code ${code}\\n`;
      }
    });
  } catch (err) {
    isBuilding = false;
    buildLogs += 'Error: ' + err.message + '\\n';
  }
});

app.listen(PORT, () => console.log('WebMC Setup & Game Server running on port ' + PORT));
