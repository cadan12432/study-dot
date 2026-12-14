import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { GoogleGenAI, Type } from "@google/genai";
import { parseNormalizedAnswerDots } from "./shared/contracts";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error("Set GEMINI_API_KEY in the server environment before starting.");
const ai = new GoogleGenAI({ apiKey });
const maxBodyBytes = 20 * 1024 * 1024;
// Instance-local guardrail, not a substitute for the API provider's quota.
const requestLimit = 60;
const windowDurationMs = 60 * 60 * 1000;
let windowStartedAt = Date.now();
let requestsInWindow = 0;
let activeRequests = 0;

function respond(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBodyBytes) throw new Error("Request too large");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function analyze(body: unknown): Promise<object> {
  if (!body || typeof body !== "object") throw new Error("Invalid request");
  const input = body as { imageBase64?: unknown; imageSize?: { width?: unknown; height?: unknown } };
  const { imageBase64, imageSize } = input;
  if (typeof imageBase64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64) ||
      typeof imageSize?.width !== "number" || typeof imageSize.height !== "number" ||
      !Number.isInteger(imageSize.width) || !Number.isInteger(imageSize.height) ||
      imageSize.width < 1 || imageSize.height < 1 || imageSize.width > 20000 || imageSize.height > 20000) {
    throw new Error("Invalid image");
  }
  const size = { width: imageSize.width, height: imageSize.height };
  const result = await ai.models.generateContent({
    model: "gemini-3.5-flash-lite",
    contents: [{ role: "user", parts: [
      { text: "This is a permitted practice multiple-choice worksheet. Return an answer only when the question and relevant choices are visible and you can solve it confidently. For each, return x at the left edge of the correct answer's label and y at its vertical center. Express x and y on a 0–1000 scale independently: x=0 is the left edge of the image, x=1000 is the right edge, y=0 is the top, and y=1000 is the bottom. Omit uncertain or cropped questions." },
      { inlineData: { mimeType: "image/jpeg", data: imageBase64 } }
    ] }],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: { answers: { type: Type.ARRAY, items: {
          type: Type.OBJECT,
          properties: {
            questionNumber: { type: Type.NUMBER }, optionLabel: { type: Type.STRING },
            x: { type: Type.NUMBER, description: "Horizontal position, normalized from 0 to 1000" },
            y: { type: Type.NUMBER, description: "Vertical position, normalized from 0 to 1000" },
            confidence: { type: Type.NUMBER }
          }, required: ["x", "y", "confidence"]
        } } },
        required: ["answers"]
      }
    }
  });
  if (!result.text) throw new Error("Empty model response");
  return { answers: parseNormalizedAnswerDots(JSON.parse(result.text), size) };
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    respond(res, 200, { status: "ok" });
    return;
  }
  if (req.method !== "POST" || req.url !== "/analyze") {
    respond(res, 404, { error: "Not found" });
    return;
  }
  const now = Date.now();
  if (now - windowStartedAt >= windowDurationMs) {
    windowStartedAt = now;
    requestsInWindow = 0;
  }
  if (requestsInWindow >= requestLimit || activeRequests >= 2) {
    res.setHeader("Retry-After", "60");
    respond(res, 429, { error: "The shared service is busy or has reached its request limit." });
    return;
  }
  requestsInWindow += 1;
  activeRequests += 1;
  try {
    respond(res, 200, await analyze(await readBody(req)));
  } catch (error: unknown) {
    const status = error && typeof error === "object" && "status" in error && typeof error.status === "number"
      ? error.status
      : undefined;
    // The provider may include credentials or request data in its message. Log only a numeric status.
    console.error(status === undefined ? "Analysis failed (no provider status)." : `Analysis failed (provider HTTP ${status}).`);
    respond(res, 400, {
      error: "Could not analyze the image.",
      ...(status !== undefined && Number.isInteger(status) && status >= 400 && status <= 599
        ? { providerStatus: status }
        : {})
    });
  } finally {
    activeRequests -= 1;
  }
});

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "127.0.0.1";
server.requestTimeout = 30_000;
server.listen(port, host, () => console.log(`Study Dot analysis server listening on ${host}:${port}`));
