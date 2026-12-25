# 01 — Grafana Cloud account and open questions

**What to build:** A Grafana Cloud stack that later tickets can send to, and answers to what the documentation left open. The user creates the account and does the steps in the web interface. An agent can prepare test files and write down the results. See the spec, `.scratch/observability/spec.md`, sections "Overall shape", "Alerts" and "Further Notes".

**Blocked by:** None — can start immediately

**Status:** ready-for-human

- [ ] A Grafana Cloud stack exists on the free plan, in an EU region.
- [x] An access token that may only write logs, metrics and traces exists. It is in the user's own environment file together with the OTLP endpoint and the instance ID, and nowhere else.
- [x] **Notifications:** a way to make sure that nothing is ever sent is found and tried with a test alert. The alert shows as firing in Grafana, and no mail arrives.
- [x] **Importing alert rules twice:** it is known whether a second import of a Prometheus rule file with fixed IDs updates or duplicates the rules, and which steps give a clean update.
- [x] **Importing a dashboard twice** with the same ID: it is known what Grafana asks and does.
- [ ] **Free plan:** it is known how many alert rules it allows, what happens above the limits, and whether a new account starts with a trial that changes retention or limits.
- [ ] The answers are in this ticket's comments. Ticket 13 turns them into README steps.
- [ ] Where an answer contradicts the spec, the spec is changed.

## Comments

**In progress.** The account exists, and the results from it are under "Confirmed in Grafana Cloud". The other answers below come from Grafana's documentation (read on 2026-12-25) and from a local trial with Grafana 13.4.1, driven through its web interface. Grafana Cloud may run another version, so the steps below confirm them there.

### Steps for the user

The test files are in `.scratch/observability/trial/`: `first/` and `second/` hold the same two files in two versions.

1. **Account:** create it at <https://grafana.com/products/cloud/> and choose an EU region for the stack. Note the plan, limits and retention that the portal shows, and what it says about the trial.
2. **Token:** in the stack, open *Administration → Cloud access policies* and create a policy with only `metrics:write`, `logs:write` and `traces:write`. Add a token to it. It is shown only once. Don't use the token that the OpenTelemetry tile offers to generate, unless its scopes are the same three.
3. **Settings:** the OTLP endpoint and the instance ID are in the Cloud Portal, on the stack's *OpenTelemetry* tile under *Configure*. Add to `.env`, and nowhere else:
   ```
   GRAFANA_CLOUD_OTLP_ENDPOINT=
   GRAFANA_CLOUD_INSTANCE_ID=
   GRAFANA_CLOUD_TOKEN=
   ```
4. **Check them:** `python .scratch/observability/trial/send-test-data.py` has to print `accepted` three times. It never prints a value.
5. **Notifications:** open *Alerting → Notification configuration → Notification policies*. Note which contact point the default policy uses in a new account. Edit the policy and choose `empty`. If it isn't offered, use the fallback under "Answers so far" instead.
6. **First import:** *Alerting → Alert rules → More → Import alert rules* (some versions call it "Import to Grafana-managed rules"; if it starts with a step for notifications, skip that), source "Prometheus YAML file", `first/uw-trial.yaml`, the stack's `…-prom` data source. **Turn "Pause imported alerting rules" off.** `UwTrialFiring` fires within two minutes. Wait five more: no mail may arrive.
7. **Second import:** the same with `second/uw-trial.yaml`. Expected: `UwTrialFiring` is now critical and says "Version 2", `UwTrialRemoved` is gone, `UwTrialAdded` is there, and nothing exists twice.
8. **Dashboard:** *Dashboards → New → Import*, `first/uw-trial-dashboard.json`, then `second/uw-trial-dashboard.json`. Expected: the second time Grafana warns about the same name and UID and offers "Import (Overwrite)". The panel then says "Version 2", and there is still one dashboard.
9. **Clean up:** delete the folder `uw-trial.yaml` with its rules, and the dashboard "UW trial".
10. **Report:** note here the contact point from step 5, whether `empty` was offered, whether a mail arrived, and anything in steps 6 to 8 that went differently. An agent can write it down and tick the boxes.
11. **After the trial (around 2027-01-09):** check in the portal that the stack is on the free plan, and note its limits and retention. Until then, the boxes about the free plan stay open.

### Confirmed in Grafana Cloud

- **Stack:** its OTLP endpoint is in the region `eu-west-4`. It accepted a log line, a metric and a span from `send-test-data.py`, with the settings from `.env`.
- **Token:** its policy has only the three write permissions.
- **Trial:** the account was reported on 2026-12-25 as being in a 14-day trial, after which it falls back to the free plan by itself. So the trial ends around 2027-01-08.
- **Free plan limits:** the user confirmed the spec's figures: 10,000 active series, and 50 GB each of logs and traces per month.
- **Notifications:** the default policy offers the contact point `empty`. With it, `UwTrialFiring` fired and no mail arrived. The fallback isn't needed.
- **Importing alert rules twice:** the second import, with the same file name and fixed IDs, updated the rules as in step 7, without duplicates. The clean update is therefore to import the file again under the same name, with pausing off. What happens to a renamed file or a removed group was tried only locally.
- **Importing a dashboard twice:** Grafana offered to overwrite, and that worked as in step 8.

### Answers so far

- **Notifications:** Grafana 13.4.1 has a built-in contact point `empty`, which sends nothing. It is the default there, and the default policy's dropdown offers it.
  - Tried with three instances side by side. The alert fired in all three. The one with a mail contact point sent a mail, the one with `empty` didn't.
  - **If the cloud doesn't offer `empty`:** a child policy with the matcher `alertname =~ .+` and a mute timing from 00:00 to 24:00. The third instance had this and sent nothing either. Mute timings can't be set on the default policy itself.
  - Either way, a rule with a contact point of its own bypasses the policies. Imported rules have none.
- **Importing alert rules twice** updates them, if the IDs are set with the label `__grafana_alert_rule_uid__`. **For ticket 13:**
  - The file name becomes the folder name, so the file must keep its name. Imported under another name, the rules with known IDs move to a new folder, and rules that are no longer in the file stay in the old one.
  - Within a group, a rule missing from the new file is deleted. A whole group missing from it stays. So all rules belong in one group, or the folder is deleted before an import that removes or renames a group.
  - The import page pauses the rules unless the switch is turned off, on every import. A second import with the switch left on silently pauses rules that were running.
  - Grafana warns that rules in the folder may be overwritten or removed, and asks for confirmation.
  - Rules are evaluated one minute behind by default (`query_offset`).
- **Importing a dashboard twice:** as in step 8. The dashboard keeps its address, and the old version stays in its history.
- **Free plan:**
  - 500 Grafana-managed alert rules with up to 1,000 alert instances each ([documentation](https://grafana.com/docs/grafana-cloud/observe-and-act/alert-and-measure-reliability/alerting/alerting-rules/create-grafana-managed-rule/)). The spec needs about a dozen.
  - A new account starts with a 14-day trial with unlimited data and users ([documentation](https://grafana.com/docs/grafana-cloud/learn-and-build/get-started/set-up-your-account/)). It then falls back to the free plan. Which retention applies during the trial is still open.
  - **Above the limits:** Grafana's documentation doesn't say it for the free plan. A [forum answer](https://community.grafana.com/t/what-happens-when-my-usage-exceed-the-free-plan-limitations/102795) says data over the limit is discarded. Still open.

**For ticket 06:** the three setting names above are a proposal and aren't in `.env.example` yet.

**Spec:** nothing found so far contradicts it.
