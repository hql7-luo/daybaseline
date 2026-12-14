import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Package the same React app for a plain file, with no account or API access.
const project = fileURLToPath(new URL("..", import.meta.url));
const bundle = await build({
  absWorkingDir: project,
  stdin: {
    contents: 'import { createRoot } from "react-dom/client"; import TrackerApp from "./src/components/tracker-app"; createRoot(document.getElementById("root")).render(<TrackerApp/>);',
    loader: "tsx", resolveDir: project, sourcefile: "demo-entry.tsx",
  },
  bundle: true, write: false, minify: true, format: "iife", platform: "browser", target: ["es2022"], jsx: "automatic",
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_DAYBASELINE_DEMO": '"1"',
    "process.env.NEXT_PUBLIC_SUPABASE_URL": '""',
    "process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY": '""',
  },
});
const reset = await readFile(path.join(project, "node_modules/tailwindcss/preflight.css"), "utf8");
const cssFiles = ["globals.css", "analytics.css", "training-editor.css", "strength-insights.css", "health-advice.css", "training-cycle.css", "daybaseline.css"];
const style = (await Promise.all(cssFiles.map((name) => readFile(path.join(project, "src/app", name), "utf8"))))
  .join("\n").replace(/^@import .*?;$/gm, "");
const icon = await readFile(path.join(project, "public/icon-192.png"));
const script = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const demoUrl = "https://hql7-luo.github.io/demos/daybaseline/";
const socialImage = "https://hql7-luo.github.io/assets/projects/daybaseline/social-preview.png";
const description = "Explore a daily view of nutrition, sleep, strength training, and weight with fictional data.";
const html = `<!doctype html><html lang="en" data-theme="light"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>DayBaseline</title>
<meta name="description" content="${description}"><link rel="canonical" href="${demoUrl}">
<meta property="og:title" content="DayBaseline Demo"><meta property="og:description" content="${description}">
<meta property="og:type" content="website"><meta property="og:url" content="${demoUrl}"><meta property="og:image" content="${socialImage}">
<meta name="twitter:card" content="summary_large_image"><link rel="icon" href="data:image/png;base64,${icon.toString("base64")}">
<style>@layer theme,base,components,utilities;@layer base{${reset}}\n${style}</style></head>
<body><div id="root"></div><script>${script}</script></body></html>`;
await writeFile(path.join(project, "demo.html"), html);
console.log("Built demo.html");
