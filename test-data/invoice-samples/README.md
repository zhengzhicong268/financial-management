# 真实发票样本目录使用说明

本目录只提交样本位置清单与空白模板，不提交真实发票。

- `manifest.template.csv`：50 个主样本位置和 10 个探索样本位置。请复制为 `manifest.local.csv`（已 Git 忽略），再按实际原票填写 `file_name`，例如 `files/S001.xml`。
- `ground-truth.template.csv`：真值模板。复制为 `ground-truth.local.csv` 后填写并双人核对。
- `results.template.csv`：识别结果模板。复制为 `results.local.csv`，只记录第 1 次未人工修正结果；复测样本可填写 `attempt = 2`、`3`。
- `files/`：放置真实或授权的测试原票，目录已被 Git 忽略。

详细流程见项目根目录 `docs/real-invoice-sampling-plan.md`。统计命令：

```bash
python scripts/evaluate_invoice_samples.py \
  --truth test-data/invoice-samples/ground-truth.local.csv \
  --results test-data/invoice-samples/results.local.csv \
  --report test-data/invoice-samples/evaluation-report.md \
  --json test-data/invoice-samples/evaluation-report.json
```

`manifest.local.csv`、`ground-truth.local.csv`、`results.local.csv`、`files/` 和 `evaluation-report.*` 均已被 `.gitignore` 忽略。运行 `git status` 仍不能替代提交前的逐文件检查。
