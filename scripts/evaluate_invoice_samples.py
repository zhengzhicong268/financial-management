#!/usr/bin/env python3
"""Evaluate invoice OCR results against manually reviewed ground truth.

Only Python's standard library is required. Primary metrics use attempt 1 and
never include manually corrected results unless --corrected is supplied.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import unicodedata
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

CORE_FIELDS = (
    ("number", "expected_number", "发票号码"),
    ("date", "expected_date", "开票日期"),
    ("buyer_name", "expected_buyer_name", "购买方名称"),
    ("buyer_tax_id", "expected_buyer_tax_id", "购买方税号"),
    ("seller_name", "expected_seller_name", "销售方名称"),
    ("seller_tax_id", "expected_seller_tax_id", "销售方税号"),
    ("amount", "expected_amount", "价税合计"),
)

AUX_FIELDS = (
    ("code", "expected_code", "发票代码"),
    ("tax_amount", "expected_tax_amount", "税额"),
    ("type", "expected_type", "票种"),
)

FIELD_LABELS = {key: label for key, _, label in CORE_FIELDS + AUX_FIELDS}


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def normalize_number(value: str) -> str:
    return re.sub(r"\s+", "", value or "")


def normalize_tax_id(value: str) -> str:
    return re.sub(r"\s+", "", value or "").upper()


def normalize_name(value: str) -> str:
    return unicodedata.normalize("NFKC", value or "").strip()


def normalize_type(value: str) -> str:
    return normalize_name(value).replace("（", "(").replace("）", ")")


def normalize_date(value: str) -> str:
    value = (value or "").strip()
    if not value:
        return ""
    match = re.search(r"(\d{4})年(\d{1,2})月(\d{1,2})日", value)
    if not match:
        match = re.search(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", value)
    if not match:
        return value
    try:
        return date(int(match.group(1)), int(match.group(2)), int(match.group(3))).isoformat()
    except ValueError:
        return value


def normalize_money(value: str, *, strict: bool = False) -> Decimal | None:
    cleaned = re.sub(r"[\s,¥￥]", "", value or "")
    if not cleaned:
        return None
    try:
        return Decimal(cleaned).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        if strict:
            raise ValueError(f"无效金额：{value}") from None
        return None


def normalize_field(key: str, value: str, *, strict: bool = False) -> Any:
    if key in ("number", "code"):
        return normalize_number(value)
    if key in ("buyer_tax_id", "seller_tax_id"):
        return normalize_tax_id(value)
    if key in ("buyer_name", "seller_name"):
        return normalize_name(value)
    if key == "date":
        return normalize_date(value)
    if key in ("amount", "tax_amount"):
        return normalize_money(value, strict=strict)
    if key == "type":
        return normalize_type(value)
    raise KeyError(key)


def is_present(key: str, raw_value: str) -> bool:
    return normalize_field(key, raw_value) not in (None, "")


def parse_attempt(value: str, fallback: int = 1) -> int:
    try:
        return int(value or fallback)
    except ValueError:
        return fallback


def validate_truth(rows: list[dict[str, str]]) -> None:
    seen: set[str] = set()
    required = ["sample_id", "expected_handling", "stratum", "expected_number", "expected_date", "expected_buyer_name", "expected_buyer_tax_id", "expected_seller_name", "expected_seller_tax_id", "expected_amount"]
    for row in rows:
        for column in required:
            if column not in row:
                raise ValueError(f"真值缺少必需列：{column}")
        sid = row["sample_id"].strip()
        if row["expected_handling"].strip() not in ("evaluate", "expected_reject"):
            raise ValueError(f"{sid} 的 expected_handling 只能是 evaluate 或 expected_reject")
        if not sid or sid in seen:
            raise ValueError(f"sample_id 为空或重复：{sid}")
        seen.add(sid)
        for key, expected_key, _ in CORE_FIELDS:
            value = row[expected_key]
            if normalize_field(key, value, strict=True) in (None, ""):
                raise ValueError(f"{sid} 的真值字段 {expected_key} 为空或无效")


def index_results(rows: list[dict[str, str]], attempt_number: int | None = None) -> tuple[dict[str, dict[str, str]], dict[str, list[dict[str, str]]]]:
    selected: dict[str, dict[str, str]] = {}
    all_by_sample: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        sid = (row.get("sample_id") or "").strip()
        attempt = parse_attempt(row.get("attempt", "1"))
        all_by_sample[sid].append(row)
        if attempt_number is None or attempt == attempt_number:
            if sid in selected:
                raise ValueError(f"样本 {sid} 存在重复的 attempt={attempt} 记录")
            selected[sid] = row
    return selected, all_by_sample


def compare_fields(truth: dict[str, str], result: dict[str, str]) -> tuple[dict[str, bool], dict[str, bool]]:
    matches: dict[str, bool] = {}
    present: dict[str, bool] = {}
    usable = result.get("status") == "extracted"
    for key, expected_key, _ in CORE_FIELDS + AUX_FIELDS:
        present[key] = usable and is_present(key, result.get(key, ""))
        expected_value = normalize_field(key, truth[expected_key], strict=True)
        matches[key] = expected_value in (None, "") or (present[key] and normalize_field(key, result.get(key, "")) == expected_value)
    return matches, present


def percentile(sorted_values: list[float], ratio: float) -> float | None:
    if not sorted_values:
        return None
    position = (len(sorted_values) - 1) * ratio
    lower = int(position)
    upper = min(lower + 1, len(sorted_values) - 1)
    fraction = position - lower
    return sorted_values[lower] * (1 - fraction) + sorted_values[upper] * fraction


def ratio_text(numerator: int, denominator: int) -> str:
    percent = f"{numerator / denominator * 100:.2f}%" if denominator else "—"
    return f"{numerator}/{denominator}（{percent}）"


def metric_for_group(truth_rows: list[dict[str, str]], selected: dict[str, dict[str, str]]) -> dict[str, Any]:
    n = len(truth_rows)
    field_metrics: dict[str, Any] = {}
    for key, _, label in CORE_FIELDS + AUX_FIELDS:
        exact = present = wrong_nonempty = 0
        for truth in truth_rows:
            result = selected.get(truth["sample_id"].strip(), {})
            matches, presence = compare_fields(truth, result)
            if matches[key]:
                exact += 1
            if presence[key]:
                present += 1
                if not matches[key]:
                    wrong_nonempty += 1
        field_metrics[key] = {
            "label": label,
            "n": n,
            "exact": exact,
            "present": present,
            "wrong_nonempty": wrong_nonempty,
            "accuracy_all": exact / n if n else None,
            "present_rate": present / n if n else None,
            "conditional_accuracy": exact / present if present else None,
        }

    full_core = 0
    for truth in truth_rows:
        result = selected.get(truth["sample_id"].strip(), {})
        if not result or result.get("status") != "extracted":
            continue
        matches, _ = compare_fields(truth, result)
        if all(matches[key] for key, _, _ in CORE_FIELDS):
            full_core += 1

    timings = []
    for truth in truth_rows:
        result = selected.get(truth["sample_id"].strip(), {})
        try:
            elapsed = float(result.get("elapsed_ms", ""))
            if elapsed >= 0:
                timings.append(elapsed)
        except (TypeError, ValueError):
            pass
    timings.sort()

    return {
        "n": n,
        "full_core_exact": full_core,
        "full_core_rate": full_core / n if n else None,
        "fields": field_metrics,
        "elapsed_ms_p50": percentile(timings, 0.50),
        "elapsed_ms_p95": percentile(timings, 0.95),
        "timed_count": len(timings),
    }


def build_evaluation(truth_path: Path, results_path: Path, corrected_path: Path | None = None) -> dict[str, Any]:
    truth_rows = read_csv(truth_path)
    if not truth_rows:
        raise ValueError("真值 CSV 没有任何样本")
    validate_truth(truth_rows)
    result_rows = read_csv(results_path)
    selected, all_results = index_results(result_rows, attempt_number=1)

    primary_truth = [row for row in truth_rows if row["expected_handling"].strip() != "expected_reject"]
    expected_reject_truth = [row for row in truth_rows if row["expected_handling"].strip() == "expected_reject"]

    groups: dict[str, Any] = {"overall_primary": metric_for_group(primary_truth, selected)}
    by_stratum: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in primary_truth:
        by_stratum[row["stratum"].strip() or "未分组"].append(row)
    for stratum, rows in sorted(by_stratum.items()):
        groups[stratum] = metric_for_group(rows, selected)

    expected_reject_results = []
    for truth in expected_reject_truth:
        result = selected.get(truth["sample_id"].strip())
        passed = bool(result and result.get("status") == "expected_rejected")
        expected_reject_results.append({"sample_id": truth["sample_id"], "passed": passed, "actual_status": result.get("status", "missing") if result else "missing"})

    failures = []
    for truth in primary_truth:
        sid = truth["sample_id"].strip()
        result = selected.get(sid, {})
        matches, presence = compare_fields(truth, result)
        for key, expected_key, label in CORE_FIELDS + AUX_FIELDS:
            if not matches[key]:
                failures.append({
                    "sample_id": sid,
                    "stratum": truth["stratum"],
                    "field": key,
                    "label": label,
                    "kind": "missing" if not presence[key] else "wrong_nonempty",
                    "expected": truth[expected_key],
                    "actual": result.get(key, "") if result else "",
                })

    missing_results = [row["sample_id"] for row in truth_rows if row["sample_id"] not in selected]

    repeatability = []
    for truth in primary_truth:
        sid = truth["sample_id"].strip()
        attempts = sorted(all_results.get(sid, []), key=lambda item: parse_attempt(item.get("attempt", "1")))[:3]
        if len(attempts) < 3:
            continue
        row = {"sample_id": sid}
        for key in ("number", "seller_name", "amount"):
            normalized = [normalize_field(key, item.get(key, "")) for item in attempts]
            row[key] = normalized[0] not in (None, "") and len(set(normalized)) == 1
        repeatability.append(row)

    corrected = None
    if corrected_path:
        corrected_rows = read_csv(corrected_path)
        corrected_selected, _ = index_results(corrected_rows, attempt_number=None)
        corrected = {"overall_primary": metric_for_group(primary_truth, corrected_selected)}

    return {
        "truth_count": len(truth_rows),
        "primary_count": len(primary_truth),
        "expected_reject_count": len(expected_reject_truth),
        "missing_result_count": len(missing_results),
        "missing_results": missing_results,
        "groups": groups,
        "expected_reject_results": expected_reject_results,
        "expected_reject_passed": sum(item["passed"] for item in expected_reject_results),
        "failures": failures,
        "repeatability": repeatability,
        "corrected": corrected,
    }


def markdown_cell(value: Any) -> str:
    return str(value if value is not None else "").replace("|", "\\|").replace("\n", " ")


def metric_row(label: str, metric: dict[str, Any]) -> str:
    return (
        f"| {label} | {ratio_text(metric['exact'], metric['n'])} "
        f"| {ratio_text(metric['present'], metric['n'])} "
        f"| {ratio_text(metric['exact'], metric['present'])} "
        f"| {ratio_text(metric['wrong_nonempty'], metric['n'])} |"
    )


def group_section(title: str, metric: dict[str, Any]) -> list[str]:
    lines = [
        f"### {title}",
        "",
        f"- 样本数：{metric['n']}",
        f"- 全票核心字段通过：**{ratio_text(metric['full_core_exact'], metric['n'])}**",
        f"- 耗时 P50 / P95：{metric['elapsed_ms_p50'] if metric['elapsed_ms_p50'] is not None else '—'} ms / {metric['elapsed_ms_p95'] if metric['elapsed_ms_p95'] is not None else '—'} ms（有耗时记录 {metric['timed_count']} 个样本）",
        "",
        "| 字段 | 全样本准确率（主指标） | 非空产出率 | 非空条件准确率（诊断） | 非空错配 |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for key, _, _ in CORE_FIELDS + AUX_FIELDS:
        lines.append(metric_row(FIELD_LABELS[key], metric["fields"][key]))
    lines.append("")
    return lines


def render_markdown(evaluation: dict[str, Any]) -> str:
    lines = [
        "# 发票识别准确率评估报告",
        "",
        "> 主指标只使用各样本第 1 次、未人工修改的识别结果。空值计为错误；宽松条件准确率仅作诊断。",
        "",
        "## 总览",
        "",
        f"- 真值样本总数：{evaluation['truth_count']}；计入主指标：{evaluation['primary_count']}；预期拒收：{evaluation['expected_reject_count']}",
        f"- 结果 CSV 缺失样本数：{evaluation['missing_result_count']}（按识别失败计入分母）",
        f"- 主样本全票核心字段通过率：**{ratio_text(evaluation['groups']['overall_primary']['full_core_exact'], evaluation['groups']['overall_primary']['n'])}**",
        f"- 预期拒收样本符合预期：{evaluation['expected_reject_passed']}/{evaluation['expected_reject_count']}",
        "",
    ]
    for key, metric in evaluation["groups"].items():
        title = "全部主样本" if key == "overall_primary" else f"分组：{key}"
        lines.extend(group_section(title, metric))

    lines.extend(["## 重复识别稳定性（前三次）", ""])
    if evaluation["repeatability"]:
        number_stable = sum(item["number"] for item in evaluation["repeatability"])
        lines.append(f"具有至少 3 次记录的主样本：{len(evaluation['repeatability'])}；号码三次完全一致：**{number_stable}/{len(evaluation['repeatability'])}**")
        for item in evaluation["repeatability"]:
            lines.append(f"- {item['sample_id']}：号码={'一致' if item['number'] else '不一致'}，销售方={'一致' if item['seller_name'] else '不一致'}，金额={'一致' if item['amount'] else '不一致'}")
    else:
        lines.append("暂无同一主样本三次尝试的完整记录。")
    lines.append("")

    if evaluation["corrected"]:
        corrected = evaluation["corrected"]["overall_primary"]
        lines.extend(["## 人工校正后（单独指标，不计入 OCR 准确率）", "", f"全票核心字段正确保存：**{ratio_text(corrected['full_core_exact'], corrected['n'])}**", ""])

    if evaluation["expected_reject_results"]:
        lines.extend(["## 预期拒收样本", ""])
        for item in evaluation["expected_reject_results"]:
            lines.append(f"- {item['sample_id']}：{'通过' if item['passed'] else '未通过'}（实际状态 {markdown_cell(item['actual_status'])}）")
        lines.append("")

    lines.extend(["## 逐字段失败明细（含敏感信息，请勿直接公开）", ""])
    if evaluation["failures"]:
        lines.extend(["| 样本 | 分组 | 字段 | 类型 | 真值 | 首次识别 |", "| --- | --- | --- | --- | --- | --- |"])
        for item in evaluation["failures"]:
            kind = "漏识别/未提取" if item["kind"] == "missing" else "非空错配"
            lines.append(f"| {markdown_cell(item['sample_id'])} | {markdown_cell(item['stratum'])} | {markdown_cell(item['label'])} | {kind} | {markdown_cell(item['expected'])} | {markdown_cell(item['actual'])} |")
    else:
        lines.append("没有失败字段。")
    lines.append("")
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="统计发票样本字段准确率与全票通过率")
    parser.add_argument("--truth", required=True, type=Path, help="双人复核后的真值 CSV")
    parser.add_argument("--results", required=True, type=Path, help="第一次未人工修正的识别结果 CSV")
    parser.add_argument("--corrected", type=Path, help="可选：人工校正后的结果 CSV，单独统计")
    parser.add_argument("--report", type=Path, help="Markdown 报告输出路径，默认打印到终端")
    parser.add_argument("--json", type=Path, help="可选：机器可读 JSON 输出路径")
    args = parser.parse_args()

    evaluation = build_evaluation(args.truth, args.results, args.corrected)
    report = render_markdown(evaluation)
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(report, encoding="utf-8")
    else:
        print(report)
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(evaluation, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"主样本全票核心字段通过率：{ratio_text(evaluation['groups']['overall_primary']['full_core_exact'], evaluation['groups']['overall_primary']['n'])}")


if __name__ == "__main__":
    main()
