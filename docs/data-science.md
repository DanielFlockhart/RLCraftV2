# Data Science

Open **Data Science** at the bottom of the dashboard navigation or visit `/?view=data-science`. The index refreshes on entry and when you select **Refresh index**. Training continues independently. Restart the control service after upgrading when no active training would be interrupted.

## Investigations

- In **Experiments**, select the training stage and session, choose held-out success and compare two backends or run IDs. The records table includes the recorded seed, population, agent count and resume source where available. Run links open logs.
- In **Training**, compare trial success by generation and split. In **Evolution**, filter to one run and compare fitness with species count. A single-run trend compares the last two windows of ten observations for a single split.
- In **Models**, compare test and validation splits or look for widening loss gaps under **Learning curves**. **Datasets** includes split coverage and audited label counts where available.
- In **Progression**, compare the median wait between successive eligible milestones. Evidence timestamps reflect when the system observed the milestone. Simultaneous observations do not establish an order.
- In **Analysis Lab**, choose a source, chart, axes and grouping. Select a heatmap cell to see the numeric pair. Select a plotted value to narrow the records table. CSV and JSON exports include all records matching the filters, including records outside the displayed chart sample. Save stores the analysis settings in this browser.

## Reading results

Date filters are inclusive UTC days. Run summaries use the start date, job results use job creation, and agent summaries use their latest episode. Worker telemetry is sampled during runs. Host data is limited by control database retention. Elapsed run and progression times include pauses.

Trial rows describe batches. Means of batch rates weight each batch equally. Run success uses total successes divided by total trials within the training or evaluation group. Experiment gap compares training against pooled held-out and evaluation batches. Use the split filter on trials to separate them. Absent measurements are excluded from statistics. Episode and sample counts describe the records found on disk.

Standard deviation uses the sample formula. Percentiles use linear interpolation. Box whiskers span the observed range. Outliers are outside 1.5 interquartile ranges beyond the quartiles. Pearson and Spearman use complete pairs, with average ranks for ties. Confidence intervals use the normal approximation and require independent runs. Related checkpoints, repeated seeds and changing environments can violate this assumption.

Group comparisons use candidate minus baseline and divide by the absolute baseline mean for percentage changes. Cohen’s d uses pooled sample deviation. The two-sided permutation estimate uses 1,999 seeded reshuffles plus the observed result. It is only shown for standalone runs with matching stages, modes and sessions, unique seeds and five or more observations per group. Check comparability and independence before interpreting a result. Multiple comparisons are unadjusted.

## Storage

The authenticated control service reads local run files, job summaries, existing dataset audits and retained SQLite history. It maintains a disposable `analytics-v1.sqlite` cache in the configured data directory. To force a rebuild, stop the service when idle, move that cache aside and open Data Science after restarting. Keep `control.sqlite` and the original run files in place. Cloud archives and deleted jobs are excluded. An interrupted or malformed JSON line increments the unreadable count. Changed files are reprocessed on the next refresh.
