"""Bundled popular PyPI & npm package corpus and Levenshtein distance matcher.

Used by Gate 3 (Slopsquatting Guard v1) for offline-capable typosquatting distance
checks without requiring external network calls.
"""

from __future__ import annotations

import json
from pathlib import Path

_DATA_FILE = Path(__file__).parent / "top_packages.json"

# Core high-frequency PyPI & npm packages (supplemented by top_packages.json)
_FALLBACK_PYPI = [
    "requests", "urllib3", "boto3", "botocore", "numpy", "pandas", "scipy", "scikit-learn",
    "pydantic", "fastapi", "uvicorn", "flask", "django", "sqlalchemy", "alembic", "celery",
    "redis", "psycopg2", "psycopg2-binary", "pymysql", "httpx", "aiohttp", "pytest", "ruff",
    "mypy", "black", "flake8", "isort", "click", "typer", "rich", "pyyaml", "toml", "tomli",
    "cryptography", "pyjwt", "passlib", "bcrypt", "pillow", "matplotlib", "seaborn", "torch",
    "tensorflow", "transformers", "openai", "anthropic", "langchain", "tiktoken", "beautifulsoup4",
    "lxml", "selenium", "playwright", "scrapy", "jinja2", "markupsafe", "werkzeug", "starlette",
    "grpcio", "protobuf", "pyarrow", "polars", "duckdb", "orjson", "ujson", "tenacity", "tqdm",
    "loguru", "structlog", "sentry-sdk", "prometheus-client", "opentelemetry-api", "stripe",
    "twilio", "sendgrid", "paramiko", "fabric", "docker", "kubernetes", "ansible", "terraform",
    "tree-sitter", "tree-sitter-python", "tree-sitter-typescript", "packaging", "setuptools",
    "wheel", "pip", "virtualenv", "poetry", "attrs", "cattrs", "marshmallow", "dateutil",
    "python-dateutil", "pytz", "tzdata", "certifi", "charset-normalizer", "idna", "six",
    "typing-extensions", "colorama", "tabulate", "openpyxl", "xlrd", "pypdf", "reportlab",
    "fastapi-users", "sqlmodel", "asyncpg", "aiosqlite", "motor", "pymongo", "elasticsearch",
    "kafka-python", "pika", "kombu", "dramatiq", "rq", "apscheduler", "croniter", "faker",
    "factory-boy", "hypothesis", "coverage", "pytest-cov", "pytest-asyncio", "pytest-mock",
    "responses", "respx", "freezegun", "mutmut", "bandit", "safety", "pip-audit",
]

_FALLBACK_NPM = [
    "react", "react-dom", "next", "vite", "typescript", "express", "fastify", "koa", "nestjs",
    "lodash", "axios", "zod", "yup", "joi", "prisma", "drizzle-orm", "typeorm", "sequelize",
    "mongoose", "pg", "mysql2", "better-sqlite3", "ioredis", "redis", "bullmq", "tailwindcss",
    "postcss", "autoprefixer", "clsx", "tailwind-merge", "class-variance-authority", "lucide-react",
    "framer-motion", "recharts", "d3", "three", "chart.js", "vitest", "jest", "playwright",
    "cypress", "supertest", "msw", "eslint", "prettier", "tsx", "ts-node", "esbuild", "rollup",
    "webpack", "babel", "dotenv", "cors", "helmet", "morgan", "winston", "pino", "jsonwebtoken",
    "bcryptjs", "argon2", "passport", "stripe", "aws-sdk", "openai", "date-fns", "dayjs",
    "moment", "luxon", "uuid", "nanoid", "chalk", "commander", "yargs", "inquirer", "ora",
    "execa", "glob", "minimatch", "chokidar", "fs-extra", "sharp", "multer", "nodemailer",
    "socket.io", "ws", "graphql", "apollo-server", "trpc", "tanstack-query", "zustand", "redux",
    "immer", "rxjs", "ramda", "cheerio", "puppeteer", "jsdom", "marked", "dompurify", "sanitize-html",
    "yaml", "js-yaml", "toml", "csv-parse", "papaparse", "xlsx", "pdf-lib", "semver", "debug",
]


def load_top_packages(ecosystem: str) -> list[str]:
    if _DATA_FILE.exists():
        try:
            payload = json.loads(_DATA_FILE.read_text(encoding="utf-8"))
            items = payload.get(ecosystem.lower())
            if isinstance(items, list) and items:
                return [str(x).lower() for x in items]
        except Exception:
            pass
    return _FALLBACK_PYPI if ecosystem.lower() == "pypi" else _FALLBACK_NPM


def levenshtein_distance(a: str, b: str, max_dist: int = 3) -> int:
    if a == b:
        return 0
    if abs(len(a) - len(b)) > max_dist:
        return max_dist + 1
    if len(a) > len(b):
        a, b = b, a
    prev = list(range(len(a) + 1))
    for i, ch_b in enumerate(b, start=1):
        curr = [i]
        row_min = i
        for j, ch_a in enumerate(a, start=1):
            cost = 0 if ch_a == ch_b else 1
            val = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
            curr.append(val)
            if val < row_min:
                row_min = val
        if row_min > max_dist:
            return max_dist + 1
        prev = curr
    return prev[-1]


def find_closest_top_package(name: str, ecosystem: str) -> tuple[str | None, int | None]:
    normalized = name.lower().replace("_", "-")
    corpus = load_top_packages(ecosystem)
    if normalized in corpus:
        return normalized, 0
    best_pkg: str | None = None
    best_dist: int = 99
    for candidate in corpus:
        cand_norm = candidate.lower().replace("_", "-")
        if cand_norm == normalized:
            return candidate, 0
        dist = levenshtein_distance(normalized, cand_norm, max_dist=2)
        if dist < best_dist:
            best_dist = dist
            best_pkg = candidate
            if dist == 1:
                break
    if best_dist <= 2:
        return best_pkg, best_dist
    return None, None
