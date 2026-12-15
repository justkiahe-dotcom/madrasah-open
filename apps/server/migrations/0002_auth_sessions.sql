-- Autentikasi: sesi login dan catatan percobaan masuk untuk rate limit.
-- Token sesi yang disimpan hanya hash SHA-256-nya; token asli hanya ada di
-- cookie httpOnly peramban pengguna.

CREATE TABLE IF NOT EXISTS sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    ip_address TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions (token_hash) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS login_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username_lower TEXT NOT NULL,
    ip_address TEXT,
    success BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_username
    ON login_attempts (username_lower, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip
    ON login_attempts (ip_address, created_at DESC);
