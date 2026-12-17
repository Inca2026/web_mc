const express = require('express');
const multer = require('multer');
const AdmZip = require('adm-zip');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const app = express();
const PORT = 8080;
const APP_DIR = path.join(__dirname, 'webcraft26');
const PUBLIC_MC = path.join(APP_DIR, 'public', 'mc');
const DIST_DIR = path.join(APP_DIR, 'dist');
const DIST_MC = path.join(DIST_DIR, 'mc');
const ASSETS_FLAG = path.join(DIST_MC, '.ready');

const upload = multer({
  dest: '/tmp/uploads/',
  limits: { fileSize: 150 * 1024 * 1024 }
});

let buildLogs = '';
let isBuilding = false;

function isReady() {
  return fs.existsSync(ASSETS_FLAG) && fs.existsSync(path.join(DIST_DIR, 'index.html'));
}

// Allow resetting setup if needed
app.get('/setup/reset', (req, res) => {
  fs.rmSync(ASSETS_FLAG, { force: true });
  res.redirect('/setup');
});

// Serve built game if ready
app.use((req, res, next) => {
  if (isReady() && !req.path.startsWith('/setup')) {
    return express.static(DIST_DIR)(req, res, next);
  }
  next();
});

app.get(['/', '/setup'], (req, res) => {
  if (isReady() && req.path === '/') return res.sendFile(path.join(DIST_DIR, 'index.html'));
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>WebMC 26.2 — Server Setup</title>
      <style>
        body { background:#0d1117; color:#e6edf3; font-family:system-ui,sans-serif; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }
        .box { background:#161b22; border:1px solid #30363d; border-radius:14px; padding:32px; max-width:520px; width:90%; text-align:center; }
        h2 { color:#58a6ff; margin-top:0; }
        input[type=file] { margin:14px 0; padding:10px; background:#0d1117; border:1px solid #30363d; border-radius:8px; color:#fff; width:100%; box-sizing:border-box; }
        button { background:#238636; color:#fff; border:none; padding:12px 20px; border-radius:8px; font-weight:bold; cursor:pointer; width:100%; font-size:1rem; }
        button:disabled { background:#21262d; color:#8b949e; cursor:not-allowed; }
        .progress-wrap { width:100%; background:#0d1117; border:1px solid #30363d; border-radius:8px; height:22px; margin-top:14px; overflow:hidden; position:relative; }
        .progress-bar { height:100%; width:0%; background:#1f6feb; transition:width 0.15s; }
        .progress-text { position:absolute; inset:0; font-size:0.78rem; line-height:22px; font-weight:bold; color:#fff; text-shadow:0 1px 2px #000; }
        pre { background:#0d1117; color:#8b949e; text-align:left; padding:12px; border-radius:8px; height:170px; overflow:auto; font-size:0.78rem; margin-top:14px; white-space:pre-wrap; }
      </style>
    </head>
    <body>
      <div class="box">
        <h2>WebMC 26.2 — Upload Client .jar</h2>
        <p style="color:#8b949e;font-size:0.88rem;">Select your Minecraft <b>26.2.jar</b> once. It will upload, extract assets, and build the game automatically.</p>
        <form id="uploadForm">
          <input type="file" id="jarFile" name="jar" accept=".jar,.zip" required />
          <button type="submit" id="btn">Upload & Deploy Game</button>
        </form>
        <div class="progress-wrap">
          <div class="progress-bar" id="pBar"></div>
          <div class="progress-text" id="pText">0% — Idle</div>
        </div>
        <pre id="logs">Waiting for 26.2.jar upload...</pre>
      </div>
      <script>
        const form = document.getElementById('uploadForm');
        const logs = document.getElementById('logs');
        const btn = document.getElementById('btn');
        const pBar = document.getElementById('pBar');
        const pText = document.getElementById('pText');

        form.onsubmit = (e) => {
          e.preventDefault();
          const file = document.getElementById('jarFile').files[0];
          if (!file) return;

          btn.disabled = true;
          btn.textContent = 'Uploading...';
          logs.textContent = 'Starting upload (' + (file.size / 1048576).toFixed(1) + ' MB)...\\n';

          const fd = new FormData();
          fd.append('jar', file);

          const xhr = new XMLHttpRequest();
          xhr.open('POST', '/setup/upload', true);

          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable) {
              const pct = Math.round((ev.loaded / ev.total) * 100);
              pBar.style.width = pct + '%';
              pText.textContent = pct < 100 ? 'Uploading: ' + pct + '%' : 'Upload Complete — Building Game...';
            }
          };

          xhr.onload = () => {
            if (xhr.status !== 200) {
              btn.disabled = false;
              btn.textContent = 'Retry Upload';
              pBar.style.background = '#da3633';
              pText.textContent = 'Upload Error (' + xhr.status + ')';
              logs.textContent += 'SERVER ERROR: ' + xhr.responseText + '\\n';
              return;
            }
            btn.textContent = 'Building Game on Server...';
            pBar.style.background = '#238636';
            startPolling();
          };

          xhr.onerror = () => {
            btn.disabled = false;
            btn.textContent = 'Retry Upload';
            pBar.style.background = '#da3633';
            pText.textContent = 'Network Connection Lost';
            logs.textContent += 'ERROR: Upload connection dropped.\\n';
          };

          xhr.send(fd);
        };

        function startPolling() {
          const poll = setInterval(async () => {
            try {
              const st = await (await fetch('/setup/status')).json();
              logs.textContent = st.logs;
              logs.scrollTop = logs.scrollHeight;
              if (st.ready) {
                clearInterval(poll);
                pText.textContent = '100% — Done! Launching...';
                logs.textContent += '\\nBuild complete! Redirecting to game...';
                setTimeout(() => location.href = '/', 1000);
              } else if (!st.building && (st.logs.includes('ERROR') || st.logs.includes('failed'))) {
                clearInterval(poll);
                btn.disabled = false;
                btn.textContent = 'Retry Upload';
                pBar.style.background = '#da3633';
                pText.textContent = 'Build Failed (See Logs)';
              }
            } catch (err) {}
          }, 1500);
        }
      </script>
    </body>
    </html>
  `);
});

app.get('/setup/status', (req, res) => {
  res.json({ ready: isReady(), building: isBuilding, logs: buildLogs });
});

app.post('/setup/upload', upload.single('jar'), (req, res) => {
  if (!req.file) return res.status(400).send('No file received.');
  if (isBuilding) return res.status(409).send('Build already running.');

  isBuilding = true;
  buildLogs = 'Received ' + req.file.originalname + '. Saving to exact MC_JAR path...\\n';
  res.status(200).send('Started');

  setImmediate(() => {
    try {
      const exactJarPath = '/repo/_src/thirdparty/thirdparty/client-26.2.jar';
      fs.mkdirSync(path.dirname(exactJarPath), { recursive: true });
      fs.copyFileSync(req.file.path, exactJarPath);
      fs.unlinkSync(req.file.path);

      const zip = new AdmZip(exactJarPath);
      const extractTarget = '/tmp/mc-extracted';
      fs.rmSync(extractTarget, { recursive: true, force: true });
      zip.extractAllTo(extractTarget, true);

      const mcAssetsPath = path.join(extractTarget, 'assets', 'minecraft');
      if (!fs.existsSync(mcAssetsPath)) {
        buildLogs += 'ERROR: Could not find assets/minecraft inside that .jar!\\n';
        isBuilding = false;
        return;
      }

      buildLogs += 'Found assets/minecraft! Running npm run assets && npm run build...\\n';
      const child = exec('npm run assets && npm run build', {
        cwd: APP_DIR,
        env: {
          ...process.env,
          MC_ASSETS: mcAssetsPath,
          MC_JAR: exactJarPath
        }
      });

      child.stdout.on('data', (d) => { buildLogs += d; });
      child.stderr.on('data', (d) => { buildLogs += d; });
      child.on('close', (code) => {
        if (code === 0) {
          // Ensure all generated public/mc files are copied into dist/mc
          if (fs.existsSync(PUBLIC_MC)) {
            fs.mkdirSync(DIST_MC, { recursive: true });
            fs.cpSync(PUBLIC_MC, DIST_MC, { recursive: true, force: true });
          }
          const files = fs.existsSync(DIST_MC) ? fs.readdirSync(DIST_MC) : [];
          buildLogs += '\\nGenerated dist/mc files: ' + files.join(', ') + '\\n';
          fs.writeFileSync(ASSETS_FLAG, 'ok');
          buildLogs += 'SUCCESS! Ready to play.\\n';
        } else {
          buildLogs += '\\nBuild failed with exit code ' + code + '\\n';
        }
        isBuilding = false;
      });
    } catch (err) {
      isBuilding = false;
      buildLogs += 'ERROR: ' + err.message + '\\n';
    }
  });
});

app.listen(PORT, '0.0.0.0', () => console.log('WebMC Setup & Game Server listening on 0.0.0.0:' + PORT));
