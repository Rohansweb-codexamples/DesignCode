# Sprout publishing service

This repository contains the Sprout editor and its publishing API.

## Deploy to Render

1. In Render, choose **New + → Blueprint**.
2. Connect the GitHub repository `Rohansweb-codexamples/DesignCode`.
3. Render detects `render.yaml` and creates the `sprout-publisher` web service.
4. In the service's Environment settings, set:
   - `GITHUB_TOKEN`: a GitHub fine-grained personal access token with **Contents: Read and write** access to `Rohansweb-codexamples/Main` only.
   - `PUBLISH_API_KEY`: a long random secret. This is the key Sprout users enter in the editor; do not put it directly in source code.
5. Deploy and copy the service URL, for example `https://sprout-publisher.onrender.com`.

## Test

Open `https://YOUR-SERVICE.onrender.com/health`. It should return JSON with `ok: true` and `configured: true`.

## API

POST `/publish` with header `X-Sprout-Key: YOUR_PUBLISH_API_KEY` and JSON body:

```json
{
  "name": "My Project",
  "html": "<!doctype html><html><body>Hello!</body></html>"
}
```

The service creates or updates `sprout/my-project/index.html` in the Main repository. It does not change the existing homepage.

The public URL is returned in the response. GitHub Pages must be enabled and serving the Main repository for that URL to become live. First-time publication may take a short while to appear.

## Security

Never add the GitHub token to the Sprout browser code or expose it to users. Keep it only in Render's private environment variables. The publish API key is also stored as a Render environment variable and entered by the user in Sprout.
