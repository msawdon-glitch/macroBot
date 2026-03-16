import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { google } from 'googleapis';
import cookieParser from 'cookie-parser';

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());
  app.use(cookieParser());

  // OAuth Setup
  const getOAuth2Client = (req: express.Request) => {
    const redirectUri = `${process.env.APP_URL}/auth/callback`;
    return new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      redirectUri
    );
  };

  // API Routes
  app.get('/api/auth/url', (req, res) => {
    try {
      const oauth2Client = getOAuth2Client(req);
      const url = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        scope: [
          'https://www.googleapis.com/auth/spreadsheets',
          'https://www.googleapis.com/auth/userinfo.profile',
        ],
        prompt: 'consent',
      });
      res.json({ url });
    } catch (error) {
      console.error('Error generating auth URL:', error);
      res.status(500).json({ error: 'Failed to generate auth URL' });
    }
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const { code } = req.query;
    if (!code || typeof code !== 'string') {
      res.status(400).send('Missing code');
      return;
    }

    try {
      const oauth2Client = getOAuth2Client(req);
      const { tokens } = await oauth2Client.getToken(code);
      
      // Store tokens in HTTP-only cookie
      res.cookie('google_tokens', JSON.stringify(tokens), {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
      });

      res.send(`
        <html>
          <body>
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS' }, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
            <p>Authentication successful. This window should close automatically.</p>
          </body>
        </html>
      `);
    } catch (error) {
      console.error('Error exchanging code for tokens:', error);
      res.status(500).send('Authentication failed');
    }
  });

  app.post('/api/auth/token', (req, res) => {
    const { access_token } = req.body;
    if (!access_token) {
      res.status(400).json({ error: 'Missing access_token' });
      return;
    }

    // Store token in HTTP-only cookie
    res.cookie('google_tokens', JSON.stringify({ access_token }), {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      maxAge: 60 * 60 * 1000, // 1 hour (Firebase token lifespan)
    });

    res.json({ success: true });
  });

  app.get('/api/auth/status', (req, res) => {
    const tokensStr = req.cookies.google_tokens;
    if (tokensStr) {
      res.json({ authenticated: true });
    } else {
      res.json({ authenticated: false });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    res.clearCookie('google_tokens', {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });
    res.json({ success: true });
  });

  app.post('/api/sheets/append', async (req, res) => {
    const tokensStr = req.cookies.google_tokens;
    if (!tokensStr) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }

    const { values } = req.body; // Expecting an array of values for a single row
    if (!values || !Array.isArray(values)) {
      res.status(400).json({ error: 'Invalid values provided' });
      return;
    }

    const sheetId = process.env.GOOGLE_SHEET_ID;
    if (!sheetId) {
      res.status(500).json({ error: 'Google Sheet ID not configured' });
      return;
    }

    try {
      const tokens = JSON.parse(tokensStr);
      const oauth2Client = getOAuth2Client(req);
      oauth2Client.setCredentials(tokens);

      const sheets = google.sheets({ version: 'v4', auth: oauth2Client });
      
      // Append the row
      await sheets.spreadsheets.values.append({
        spreadsheetId: sheetId,
        range: 'Sheet1!A:G', // Adjust range if needed
        valueInputOption: 'USER_ENTERED',
        requestBody: {
          values: [values],
        },
      });

      res.json({ success: true });
    } catch (error: any) {
      console.error('Error appending to sheet:', error);
      res.status(500).json({ error: error.message || 'Failed to append to sheet' });
    }
  });

  app.post('/api/sheets/delete', async (req, res) => {
    const { date, time, foodItem } = req.body;
    const tokensStr = req.cookies.google_tokens;
    
    if (!tokensStr) {
      res.status(401).json({ error: 'Not connected to Google Sheets' });
      return;
    }

    const sheetId = process.env.GOOGLE_SHEET_ID;
    if (!sheetId) {
      res.status(500).json({ error: 'Google Sheet ID not configured' });
      return;
    }

    try {
      const tokens = JSON.parse(tokensStr);
      const oauth2Client = getOAuth2Client(req);
      oauth2Client.setCredentials(tokens);

      const sheets = google.sheets({ version: 'v4', auth: oauth2Client });
      
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: 'Sheet1!A:C',
      });

      const rows = response.data.values;
      if (!rows || rows.length === 0) {
        res.json({ success: true, message: 'No rows found' });
        return;
      }

      let rowIndexToDelete = -1;
      for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        if (row[0] === date && row[1] === time && row[2] === foodItem) {
          rowIndexToDelete = i;
          break;
        }
      }

      if (rowIndexToDelete === -1) {
        res.json({ success: true, message: 'Row not found' });
        return;
      }

      const spreadsheet = await sheets.spreadsheets.get({
        spreadsheetId: sheetId,
      });
      
      const sheet = spreadsheet.data.sheets?.find(s => s.properties?.title === 'Sheet1') || spreadsheet.data.sheets?.[0];
      const actualSheetId = sheet?.properties?.sheetId || 0;

      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          requests: [
            {
              deleteDimension: {
                range: {
                  sheetId: actualSheetId,
                  dimension: 'ROWS',
                  startIndex: rowIndexToDelete,
                  endIndex: rowIndexToDelete + 1,
                },
              },
            },
          ],
        },
      });

      res.json({ success: true });
    } catch (error: any) {
      console.error('Error deleting from sheet:', error);
      res.status(500).json({ error: error.message || 'Failed to delete from sheet' });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
