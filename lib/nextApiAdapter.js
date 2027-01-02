import { NextResponse } from "next/server";

export async function runLegacyHandler(handler, request) {
  const urlObj = new URL(request.url);
  const query = {};
  urlObj.searchParams.forEach((value, key) => {
    query[key] = value;
  });

  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  let body = undefined;
  if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS") {
    const rawText = await request.text();
    if (rawText) {
      try {
        body = JSON.parse(rawText);
      } catch {
        body = rawText;
      }
    } else {
      body = {};
    }
  }

  const req = {
    method: request.method,
    url: urlObj.pathname + urlObj.search,
    headers,
    query,
    body,
  };

  let statusCode = 200;
  const resHeaders = new Headers();
  let responseBody = null;
  let isJson = false;
  let finished = false;

  const res = {
    setHeader(k, v) {
      if (v !== undefined && v !== null) resHeaders.set(k, String(v));
      return res;
    },
    status(code) {
      statusCode = Number(code) || 200;
      return res;
    },
    json(obj) {
      isJson = true;
      responseBody = obj;
      finished = true;
      return res;
    },
    send(val) {
      if (typeof val === "object" && val !== null) {
        isJson = true;
        responseBody = val;
      } else {
        isJson = false;
        responseBody = val === undefined || val === null ? "" : String(val);
      }
      finished = true;
      return res;
    },
    end(val) {
      if (val !== undefined) responseBody = String(val);
      finished = true;
      return res;
    },
  };

  const maybeRet = await handler(req, res);
  if (!finished && maybeRet && typeof maybeRet === "object" && "statusCode" in maybeRet) {
    statusCode = maybeRet.statusCode || 200;
    if (maybeRet.headers) {
      Object.entries(maybeRet.headers).forEach(([k, v]) => resHeaders.set(k, String(v)));
    }
    responseBody = maybeRet.body || "";
    isJson = false;
  }

  if (isJson) {
    return NextResponse.json(responseBody, { status: statusCode, headers: resHeaders });
  }
  return new NextResponse(responseBody ?? "", { status: statusCode, headers: resHeaders });
}
