const EXT_LANG = {
  ".md": "md",
  ".markdown": "md",
  ".sql": "sql",
  ".json": "json",
  ".css": "css",
  ".html": "html",
  ".htm": "html",
  ".xml": "xml",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "toml",
  ".sh": "sh",
  ".bash": "bash",
  ".env": "env",
  ".ini": "ini",
  ".conf": "conf",
  ".cfg": "cfg",
  ".txt": "plain",
  ".csv": "csv",
  ".gitignore": "plain",
  ".dockerignore": "plain",
  ".editorconfig": "plain",
  ".py": "python",
  ".pyw": "python",
  ".pyi": "python",
  ".rb": "ruby",
  ".rake": "ruby",
  ".gemspec": "ruby",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".kt": "kotlin",
  ".kts": "kotlin",
  ".swift": "swift",
  ".c": "c",
  ".h": "c",
  ".cpp": "c",
  ".hpp": "c",
  ".cc": "c",
  ".cxx": "c",
  ".hh": "c",
  ".cs": "csharp",
  ".php": "php",
  ".phtml": "php",
  ".dart": "dart",
  ".lua": "lua",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".graphql": "graphql",
  ".gql": "graphql",
  ".prisma": "prisma",
  ".dockerfile": "dockerfile",
  ".r": "plain",
  ".scala": "java",
  ".groovy": "java",
  ".gradle": "java",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".gif": "image",
  ".svg": "image",
  ".webp": "image",
  ".bmp": "image",
  ".ico": "image",
  ".pdf": "binary",
  ".zip": "binary",
  ".tar": "binary",
  ".gz": "binary",
  ".woff": "binary",
  ".woff2": "binary",
  ".ttf": "binary",
  ".eot": "binary",
  ".mp3": "binary",
  ".mp4": "binary",
  ".wav": "binary",
  ".avi": "binary",
  ".mov": "binary",
};

const FILE_LIKE_BASENAMES = new Set([
  "Dockerfile",
  "Makefile",
  "Procfile",
  "LICENSE",
  "README",
  "CHANGELOG",
  "Gemfile",
  "Rakefile",
  "Vagrantfile",
]);

function normalizeDirectoryPath(path) {
  return String(path || "").replace(/^\.\//, "").replace(/\/$/, "");
}

export function getSourceLanguage(path) {
  if (!path) return "js";
  const base = path.split("/").pop() || "";
  const dot = path.lastIndexOf(".");
  if (dot >= 0) {
    const ext = EXT_LANG[path.substring(dot).toLowerCase()];
    if (ext) return ext;
  }
  if (base === "Dockerfile") return "dockerfile";
  if (["Makefile", "Procfile", "LICENSE", "README", "CHANGELOG"].some((name) => base.startsWith(name))) {
    return "plain";
  }
  return dot < 0 ? "plain" : "js";
}

export function isDirectoryLikePath(path, directoryIndex = null) {
  if (!path) return false;
  const norm = normalizeDirectoryPath(path);
  const base = norm.split("/").pop() || "";
  const pathLooksLikeDir = path.endsWith("/") || (!path.includes(".") && !FILE_LIKE_BASENAMES.has(base));
  if (pathLooksLikeDir) return true;
  if (!directoryIndex) return false;

  const directories = Array.isArray(directoryIndex.directories)
    ? directoryIndex.directories
    : [];
  for (const dir of directories) {
    const normalized = normalizeDirectoryPath(dir);
    if (normalized === norm || normalized.startsWith(`${norm}/`)) return true;
  }
  return false;
}

export function buildDirectoryInfo(path, directoryInfo = null) {
  const norm = normalizeDirectoryPath(path);
  const lines = [`Directory: ${norm || "."}`, "-".repeat(60), ""];
  if (!directoryInfo) {
    lines.push("Directory metadata is not available.");
    return lines.join("\n");
  }

  const subdirectories = Array.from(directoryInfo.subdirectories || []).map(String).filter(Boolean).sort();
  const directFiles = Array.from(directoryInfo.files || []).map(String).filter(Boolean).sort();
  const fileTypes = directoryInfo.fileTypes && typeof directoryInfo.fileTypes === "object"
    ? directoryInfo.fileTypes
    : {};

  if (subdirectories.length > 0) {
    lines.push(`Subdirectories (${subdirectories.length}):`);
    for (const dir of subdirectories) lines.push(`  - ${dir}/`);
    lines.push("");
  }

  if (directFiles.length > 0) {
    lines.push(`Files (${directFiles.length}):`);
    for (const file of directFiles) lines.push(`  - ${file}`);
    lines.push("");
  }

  const sortedExt = Object.entries(fileTypes).sort((a, b) => b[1] - a[1]);
  if (sortedExt.length > 0) {
    lines.push("File types:");
    for (const [ext, count] of sortedExt) {
      const bar = "#".repeat(Math.min(count, 30));
      lines.push(`  ${ext.padEnd(12)} ${String(count).padStart(4)}  ${bar}`);
    }
    lines.push("");
  }

  lines.push("-".repeat(60));
  const totalFiles = Number.isFinite(directoryInfo.totalFiles) ? directoryInfo.totalFiles : directFiles.length;
  const totalSubdirectories = Number.isFinite(directoryInfo.totalSubdirectories)
    ? directoryInfo.totalSubdirectories
    : subdirectories.length;
  lines.push(`Total: ${totalFiles} files across ${totalSubdirectories} subdirectories`);

  if (directoryInfo.symbolCount > 0) {
    lines.push(`Symbols: ${directoryInfo.symbolCount} exported nodes in this directory`);
  }

  return lines.join("\n");
}
