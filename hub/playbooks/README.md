# Playbooks

Method files for Ferminal's workflows (`hub/workflows.py`). Each one is a `SKILL.md` from Anthropic's
Claude for Financial Services repository (github.com/anthropics/financial-services), Apache License 2.0,
copy in `LICENSE`.

| File | Source in that repository |
|---|---|
| client-review.md | plugins/agent-plugins/meeting-prep-agent/skills/client-review |
| thesis-tracker.md | plugins/vertical-plugins/equity-research/skills/thesis-tracker |
| earnings-preview.md | plugins/vertical-plugins/equity-research/skills/earnings-preview |
| earnings-analysis.md | plugins/vertical-plugins/equity-research/skills/earnings-analysis |
| catalyst-calendar.md | plugins/vertical-plugins/equity-research/skills/catalyst-calendar |
| idea-generation.md | plugins/vertical-plugins/equity-research/skills/idea-generation |
| sector-overview.md | plugins/vertical-plugins/equity-research/skills/sector-overview |
| competitive-analysis.md | plugins/vertical-plugins/financial-analysis/skills/competitive-analysis |
| dcf-model.md | plugins/vertical-plugins/financial-analysis/skills/dcf-model |

Changes: `dcf-model.md` is trimmed to the overview, the ten-step DCF process and the common-mistakes list;
the Excel build instructions were removed. The others are unchanged. Ferminal puts a short adapter in front
of each (web search only, one individual investor, no files, decks or trades) in `hub/workflows.py`.
