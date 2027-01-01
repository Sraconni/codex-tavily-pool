-- Both the Windows manager and the bundled MCP use this schema.
-- IDs are random vault/record identifiers. No key, URL or query is stored here.
CREATE TABLE IF NOT EXISTS turns (
    pool TEXT NOT NULL,
    channel TEXT NOT NULL,
    rid TEXT NOT NULL,
    PRIMARY KEY (pool, channel)
);
CREATE TABLE IF NOT EXISTS counts (
    pool TEXT NOT NULL,
    channel TEXT NOT NULL,
    rid TEXT NOT NULL,
    calls INTEGER NOT NULL CHECK (calls >= 0),
    PRIMARY KEY (pool, channel, rid)
);
CREATE TABLE IF NOT EXISTS pauses (
    pool TEXT NOT NULL,
    rid TEXT NOT NULL,
    until REAL NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (pool, rid)
);
CREATE TABLE IF NOT EXISTS activity (
    rid TEXT PRIMARY KEY,
    last_used INTEGER NOT NULL DEFAULT 0,
    last_status TEXT NOT NULL DEFAULT '',
    cost_nanos INTEGER NOT NULL DEFAULT 0,
    priced INTEGER NOT NULL DEFAULT 0,
    attempt INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS team_pauses (
    team TEXT PRIMARY KEY,
    until REAL NOT NULL,
    tag TEXT NOT NULL
);
