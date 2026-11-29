/*
    MIT License
    
    Copyright (c) 2025 Christian I. Cabrera || XianFire Framework
    Mindoro State University - Philippines

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
    */
    
import express from "express";
import path from "path";
import session from "express-session";
import flash from "connect-flash";
import router from "./routes/index.js";
import posApi from "./routes/posApi.js";
import fs from 'fs';
import hbs from "hbs";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3002;
const isProduction = process.env.NODE_ENV === "production";

// Behind nginx (HTTPS), trust the proxy so req.ip and secure cookies work.
if (process.env.TRUST_PROXY === "true") app.set("trust proxy", 1);
app.disable("x-powered-by");

// CORS is off unless CORS_ORIGINS lists allowed browser origins (comma-separated). The web pages are
// same-origin and the POS API is server-to-server, so neither needs it.
import cors from "cors";
const corsOrigins = String(process.env.CORS_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
if (corsOrigins.length) app.use(cors({ origin: corsOrigins, credentials: true }));

if (isProduction && String(process.env.SESSION_SECRET || "").length < 32) {
  throw new Error("SESSION_SECRET (at least 32 characters) must be set in .env when NODE_ENV=production.");
}

// POS device API (API key, no session/cookies). Mounted before the session and body parsers on purpose.
app.use("/api/pos/v1", posApi);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(process.cwd(), "public")));

app.use(session({
  name: "pharmacare.sid",
  secret: process.env.SESSION_SECRET || "xianfire-secret-key", // dev only; production requires SESSION_SECRET (checked above)
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true", // set true when the site is served over HTTPS
    maxAge: 8 * 60 * 60 * 1000                    // signed in for 8 hours
  }
}));
app.use(flash());

app.engine("xian", async (filePath, options, callback) => {
  try {
     const originalPartialsDir = hbs.partialsDir;
    hbs.partialsDir = path.join(__dirname, 'views');

    const result = await new Promise((resolve, reject) => {
      hbs.__express(filePath, options, (err, html) => {
        if (err) return reject(err);
        resolve(html);
      });
    });

    hbs.partialsDir = originalPartialsDir;
    callback(null, result);
  } catch (err) {
    callback(err);
  }
});
app.use((req, res, next) => {
  res.locals.success_msg = req.flash("success_msg");
  res.locals.error_msg = req.flash("error_msg");
  next();
});


app.set("views", path.join(__dirname, "views"));
app.set("view engine", "xian");
const partialsDir = path.join(__dirname, "views/partials");
fs.readdir(partialsDir, (err, files) => {
  if (err) {
    console.error("❌ Could not read partials directory:", err);
    return;
  }

   files
    .filter(file => file.endsWith('.xian'))
    .forEach(file => {
      const partialName = file.replace('.xian', ''); 
      const fullPath = path.join(partialsDir, file);

      fs.readFile(fullPath, 'utf8', (err, content) => {
        if (err) {
          console.error(`❌ Failed to read partial: ${file}`, err);
          return;
        }
        hbs.registerPartial(partialName, content);
        
      });
    });
});

app.use("/", router);

// Last-resort error handler: log the error and show a readable page instead of crashing.
app.use((err, req, res, next) => {
  console.error(err);
  const schemaOutdated = err.original?.code === "ER_BAD_FIELD_ERROR" || err.original?.code === "ER_NO_SUCH_TABLE";
  res.status(500).send(schemaOutdated
    ? "<h2>Database schema is out of date</h2><p>Stop the server, run <code>npm run migrate</code>, then start it again.</p>"
    : "<h2>Something went wrong</h2><p>The error has been logged on the server.</p>");
});

export default app;

if (!process.env.ELECTRON) {
  // HOST=127.0.0.1 on the server (only nginx reaches the app); unset = all interfaces (local network use).
  const HOST = process.env.HOST || undefined;
  const startServer = (port) => {
    const server = app.listen(port, HOST, () => console.log(`🔥 Pharma running at http://${HOST || "localhost"}:${port}`));
    server.on("error", (error) => {
      // In production a busy port is an error: moving to another port would break nginx and the POS link.
      if (error.code === "EADDRINUSE" && !isProduction) {
        const fallbackPort = port + 1;
        console.warn(`⚠️ Port ${port} is busy. Trying port ${fallbackPort}...`);
        startServer(fallbackPort);
      } else {
        throw error;
      }
    });
  };
  startServer(PORT);
}
