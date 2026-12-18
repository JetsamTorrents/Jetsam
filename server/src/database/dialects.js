/* SPDX-License-Identifier: GPL-3.0-or-later */
function assertIdentifier(value) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) throw new Error("Invalid SQL identifier");
  return value;
}

function splitStatements(sql) {
  const statements = [];
  let current = "";
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  let escaped = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (lineComment) {
      current += ch;
      if (ch === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      current += ch;
      if (ch === "*" && next === "/") {
        current += next;
        i++;
        blockComment = false;
      }
      continue;
    }
    if (quote) {
      current += ch;
      if (escaped) { escaped = false; continue; }
      if (ch === "\\" && quote !== "\x60") { escaped = true; continue; }
      if (ch === quote) {
        if (next === quote) { current += next; i++; }
        else quote = null;
      }
      continue;
    }
    if (ch === "-" && next === "-") {
      current += ch + next;
      i++;
      lineComment = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      current += ch + next;
      i++;
      blockComment = true;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "\x60") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function replaceQuestionMarks(sql) {
  let index = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  let escaped = false;
  let out = "";
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (lineComment) {
      out += ch;
      if (ch === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      out += ch;
      if (ch === "*" && next === "/") { out += next; i++; blockComment = false; }
      continue;
    }
    if (quote) {
      out += ch;
      if (escaped) { escaped = false; continue; }
      if (ch === "\\" && quote !== "\x60") { escaped = true; continue; }
      if (ch === quote) {
        if (next === quote) { out += next; i++; }
        else quote = null;
      }
      continue;
    }
    if (ch === "-" && next === "-") { out += ch + next; i++; lineComment = true; continue; }
    if (ch === "/" && next === "*") { out += ch + next; i++; blockComment = true; continue; }
    if (ch === "'" || ch === '"' || ch === "\x60") { quote = ch; out += ch; continue; }
    if (ch === "?") { out += "$" + (++index); continue; }
    out += ch;
  }
  return out;
}

function quoteMysqlKey(sql) {
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  let escaped = false;
  let out = "";
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (lineComment) {
      out += ch;
      if (ch === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      out += ch;
      if (ch === "*" && next === "/") { out += next; i++; blockComment = false; }
      continue;
    }
    if (quote) {
      out += ch;
      if (escaped) { escaped = false; continue; }
      if (ch === "\\" && quote !== "\x60") { escaped = true; continue; }
      if (ch === quote) {
        if (next === quote) { out += next; i++; }
        else quote = null;
      }
      continue;
    }
    if (ch === "-" && next === "-") { out += ch + next; i++; lineComment = true; continue; }
    if (ch === "/" && next === "*") { out += ch + next; i++; blockComment = true; continue; }
    if (ch === "'" || ch === '"' || ch === "\x60") { quote = ch; out += ch; continue; }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j++;
      const word = sql.slice(i, j);
      out += word === "key"
        ? String.fromCharCode(96) + "key" + String.fromCharCode(96)
        : word;
      i = j - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function normalizeSql(sql, provider) {
  let text = String(sql);
  if (provider === "mysql" || provider === "mariadb") {
    text = text.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, "INSERT IGNORE INTO");
    const nothing = text.match(/\s+ON\s+CONFLICT\s*\([^)]*\)\s+DO\s+NOTHING\s*$/i);
    if (nothing) {
      text = text.slice(0, nothing.index);
      text = text.replace(/\bINSERT\s+INTO\b/i, "INSERT IGNORE INTO");
    }
    const update = text.match(/\s+ON\s+CONFLICT\s*\([^)]*\)\s+DO\s+UPDATE\s+SET\s+([\s\S]*)$/i);
    if (update) {
      const prefix = text.slice(0, update.index);
      const assignments = update[1].replace(/\bexcluded\.([a-z_][a-z0-9_]*)/gi, "VALUES($1)");
      text = prefix + " ON DUPLICATE KEY UPDATE " + assignments;
    }
    text = text.replace(/\s+COLLATE\s+NOCASE\b/gi, "");
    return quoteMysqlKey(text);
  }
  if (provider === "postgres") {
    let ignore = false;
    text = text.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i, () => {
      ignore = true;
      return "INSERT INTO";
    });
    text = text.replace(/\b([a-z_][a-z0-9_]*)\s+LIKE\s+(\?)\s+COLLATE\s+NOCASE\b/gi, "LOWER($1) LIKE LOWER($2)");
    text = text.replace(/\b([a-z_][a-z0-9_]*)\s*=\s*(\?)\s+COLLATE\s+NOCASE\b/gi, "LOWER($1) = LOWER($2)");
    text = text.replace(/\b([a-z_][a-z0-9_]*)\s+COLLATE\s+NOCASE\b/gi, "LOWER($1)");
    text = replaceQuestionMarks(text);
    if (ignore) text += " ON CONFLICT DO NOTHING";
    return text;
  }
  return text;
}

function mysqlSchema(schema) {
  return splitStatements(schema).map((statement) => {
    let text = statement.replace(/^\s*--[^\n]*(?:\n|$)/gm, "");
    text = text.replace(/\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi, "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY");
    text = text.replace(/\bINTEGER\b/gi, "BIGINT");
    text = text.replace(/\bREAL\b/gi, "DOUBLE");
    text = text.replace(/\bTEXT\b/gi, "LONGTEXT");
    text = text.replace(/([,(]\s*)\x60?(id|key|token_hash|item_key|code|pid|public_id|username|email|match_text|kind|source|source_id|status|role|type|host_pid|custom_id)\x60?\s+LONGTEXT\b/gi, (_line, prefix, column) => {
      const name = column.toLowerCase();
      return prefix + column + " " + (name === "email" ? "VARCHAR(254)" : "VARCHAR(191)");
    });
    text = text.replace(/([,(]\s*)value\s+LONGTEXT(?=\s+(?:PRIMARY KEY|NOT NULL UNIQUE|UNIQUE))/gi, "$1value VARCHAR(191)");
    text = text.replace(/\s+COLLATE\s+NOCASE\b/gi, "");
    text = text.replace(/\bCREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\b/gi, (_m, unique) => "CREATE " + (unique || "") + "INDEX");
    text = text.replace(/\s+WHERE\s+public_id\s+IS\s+NOT\s+NULL\b/gi, "");
    text = quoteMysqlKey(text);
    if (/^CREATE\s+TABLE\b/i.test(text) && !/\bENGINE\s*=/i.test(text)) {
      text += " ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci";
    }
    return text;
  });
}

function postgresSchema(schema) {
  return splitStatements(schema).map((statement) => {
    let text = statement.replace(/^\s*--[^\n]*(?:\n|$)/gm, "");
    text = text.replace(/\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi, "BIGSERIAL PRIMARY KEY");
    text = text.replace(/\bINTEGER\b/gi, "BIGINT");
    text = text.replace(/\bREAL\b/gi, "DOUBLE PRECISION");
    text = text.replace(/\s+UNIQUE\s+COLLATE\s+NOCASE\b/gi, "");
    text = text.replace(/\s+COLLATE\s+NOCASE\b/gi, "");
    return text;
  });
}


module.exports = { assertIdentifier, splitStatements, replaceQuestionMarks, quoteMysqlKey, normalizeSql, mysqlSchema, postgresSchema };