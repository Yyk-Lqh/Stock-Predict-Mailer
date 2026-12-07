"""Project branding and stable integration identifiers.

The display name is Stock-Research-Workbench and the preferred CLI is stock-research-workbench.
The installed distribution, import package, and environment prefix retain
their existing identifiers for upgrades and scripted integrations.
"""
from __future__ import annotations

import os

PROJECT_NAME = "Stock-Research-Workbench"
DISTRIBUTION_NAME = "stock-predict-mailer"
PACKAGE_NAME = "stock_predict_mailer"
COMMAND = PROJECT_NAME.lower()
LEGACY_COMMAND = DISTRIBUTION_NAME
CRAWLER_COMMAND = f"{COMMAND}-crawler"
CRAWLER_VERIFY_COMMAND = f"{CRAWLER_COMMAND}-verify"
DATAMART_COMMAND = f"{COMMAND}-datamart"
ENV_PREFIX = "STOCK_PREDICT_MAILER"
LEGACY_ENV_PREFIX = "SPM"

SUMMARY_ZH = "本机股票研究、预测分析与可视化工作流"
SUMMARY_EN = "Local stock research workbench with forecast analysis, knowledge retrieval, and visual workflows"


def env(name: str, default: str = "") -> str:
    """Read ``STOCK_PREDICT_MAILER_<name>``, falling back to the legacy ``SPM_<name>``.

    The fallback exists only so a machine configured before 0.5.1 keeps starting;
    new documentation and new configuration must use the canonical prefix.
    """
    key = f"{ENV_PREFIX}_{name}"
    value = os.environ.get(key)
    if value is None:
        value = os.environ.get(f"{LEGACY_ENV_PREFIX}_{name}")
    return default if value is None else value


def env_key(name: str) -> str:
    """Canonical variable name for ``name``, for messages and documentation."""
    return f"{ENV_PREFIX}_{name}"


def version() -> str:
    from . import __version__

    return __version__


def banner() -> str:
    return f"{PROJECT_NAME} {version()}"
