# Study Dot

Study Dot is an Electron app for permitted practice questions. When study mode is on, it checks the selected display locally about once a second, follows recognizable vertical scrolling, and moves existing dots with the page. It sends an image to the analysis server when the display changes and settles, waiting at least 30 seconds between requests. Large jumps, page changes, and difficult-to-track layouts may cause dots to disappear until the next analysis. Stop study mode to stop new captures and remove the dots. The dot diameter is adjustable; a fixed minimum confidence filters uncertain answers.

The app does not bypass protected capture restrictions. Gemini can make mistakes, so treat answers as study hints.

## Run locally on macOS

Install Node.js 20 or later. In Terminal, go to this project folder and install the dependencies:

~~~sh
cd "/Users/cadan/Documents/Codex/2026-12-10/referenced-chatgpt-conversation-this-is-an"
npm install
~~~

In that Terminal window, start the server. When prompted, paste your Gemini API key and press Enter; it will not be displayed:

~~~zsh
read -rs 'GEMINI_API_KEY?Gemini API key: '
export GEMINI_API_KEY
npm run server
~~~

Keep that window open. Set `serverUrl` in `server-config.json` to `http://127.0.0.1:8787` if you want to use this local server. Otherwise the app uses the configured shared HTTPS service. In a second Terminal window, start the app:

~~~sh
cd "/Users/cadan/Documents/Codex/2026-12-10/referenced-chatgpt-conversation-this-is-an"
npm start
~~~

Choose your display and turn on study mode. Minimize Study Dot to reveal the practice page; bring it back and turn study mode off when done. macOS may ask for Screen Recording permission in System Settings. While study mode is on, changed screenshots are sent to the analysis server and Google Gemini automatically. Avoid displaying sensitive information on the selected screen.

The local command keeps the key in the server process environment for that session. It does not save the key for future sessions; for a persistent shared service, use your hosting provider's encrypted secret storage as described below. Do not put the key into the desktop app, client configuration, source code, or chat.

## Free Render deployment

The included `render.yaml` prepares a Render Free web service. It skips downloading the desktop Electron runtime on the server. A Render account, a GitHub repository containing this project, and a Gemini API key are needed to deploy; none is created automatically. Keep the key out of GitHub and enter it directly in Render's environment settings when prompted. Do not include a real key in source files or share it in chat.

In Render, create a Blueprint from the GitHub repository and set `GEMINI_API_KEY` when prompted. Choose the Free plan. Once deployed, copy the service's HTTPS address into `server-config.json` and rebuild the desktop app; users then connect to the same server without entering a key. Only localhost HTTP and remote HTTPS are accepted. The first request after an idle period can take around a minute while the free service wakes up.

The shared service is public and anyone who knows its address can use its Gemini quota. It limits each running server instance to 60 requests per hour and 2 at once, shared by everyone. This is a basic guardrail only: the counters reset on restart or sleep and are not a durable spending limit. Render's free hosting and Google's separate API quota both have limits. Use a Google project without paid billing if charges must be avoided; free access may stop when its quota is exhausted.

## Sharing with multiple people

The included server is a starting point, not a public production service. It listens on localhost by default; the desktop app uses the URL in `server-config.json`. To share it:

1. Deploy the analysis server to a hosting service and place `GEMINI_API_KEY` in its encrypted secrets manager. Configure the hosting service to supply the secret to the server process; do not bundle it in the app. The server reads `PORT` and `HOST` from its environment.
2. Put the server behind HTTPS. The included service is public by design and has only a basic shared, in-memory request limit. Monitor usage and add stronger abuse controls if necessary.
3. Set `serverUrl` in `server-config.json` to the HTTPS origin of the deployed server before building the distributed desktop app. The URL contains no API key. Only localhost HTTP and remote HTTPS are accepted.
4. Build the desktop app on each target OS using `npm run package:mac` or `npm run package:win`. Signing and macOS notarization are needed for trusted public distribution.

Hosting and a public URL are not provisioned by this project. Environment variables are not themselves encrypted storage; use the hosting provider's secrets manager to encrypt the stored value.

## Testing

Run `npm test` for validation of preferences and model coordinates. For an end-to-end test, start the server with a valid Gemini key, start the app, capture a permitted practice page, and check that dots are aligned, click-through, and disappear with **Hide overlay**. Test display scaling and capture permissions on both macOS and Windows.

Images and model results are held in memory during processing. The key remains on the server, and user preferences are stored locally. The server currently returns generic errors; check connectivity and server settings if analysis fails.
