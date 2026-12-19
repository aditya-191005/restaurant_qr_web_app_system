/* eslint-disable @typescript-eslint/no-require-imports */
/* Temporary build-time diagnostic for Vercel jose/jwks-rsa resolution */
const { execSync } = require("node:child_process");
const path = require("node:path");

console.log("=== VERCEL JOSE DIAGNOSTIC START ===");
console.log("Node version:", process.version);

try {
  const tree = execSync("npm ls firebase-admin jwks-rsa jose --all", {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  console.log("npm ls output:\n" + tree.trim());
} catch (err) {
  console.log("npm ls output (non-zero exit):\n" + (err.stdout || err.message));
}

try {
  const firebaseAdminPath = require.resolve("firebase-admin");
  const jwksRsaPkgPath = require.resolve("jwks-rsa/package.json", {
    paths: [path.dirname(firebaseAdminPath)],
  });
  const jwksRsaPkg = require(jwksRsaPkgPath);
  console.log("jwks-rsa version:", jwksRsaPkg.version);
  console.log("jwks-rsa package path:", jwksRsaPkgPath);

  const joseFromJwksPath = require.resolve("jose", {
    paths: [path.dirname(jwksRsaPkgPath)],
  });
  const josePkgPath = require.resolve("jose/package.json", {
    paths: [path.dirname(jwksRsaPkgPath)],
  });
  const josePkg = require(josePkgPath);
  console.log("jose version:", josePkg.version);
  console.log("jose resolved entry from jwks-rsa:", joseFromJwksPath);
} catch (err) {
  console.error("Resolution diagnostic error:", err && err.message ? err.message : err);
}

console.log("=== VERCEL JOSE DIAGNOSTIC END ===");
