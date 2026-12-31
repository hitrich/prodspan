# Cutroom AI launch week

Cutroom AI is a fictional $29/month editor that turns an interview into three captioned vertical clips. In this example the team has run a private pilot and just finished its first week of promotion. All interviews, source reports, companies, costs and purchases are synthetic.

## Open the example

Select **Cutroom AI** in the demo workspace menu. If it is missing, start the [local demo](../README.md) from this version of the project and run the following command on its Docker host.

```sh
docker compose run --rm migrate node --import tsx seeds/cutroom/index.ts
```

For a native Node development environment, use `pnpm seed:cutroom` after `pnpm seed:acme` in the same demo shell. Reload the app to refresh the workspace list. Both methods keep an existing Cutroom workspace intact. Private installations with demo mode disabled cannot run this fixture.

## Follow a launch decision

1. Open [Idea Radar](http://localhost:3000/radar?sample=cutroom). Compare speaker tracking with guest name corrections, approval receipts and highlight context. Ask “Which idea is worth pursuing and why?” Select **Test with a buyer** to get an interview guide. Compare the ideas in **Needs revision**. Under **Promoted**, open **Turn an interview into three shorts** and follow it to the bet.
2. In [Pivot Studio](http://localhost:3000/pivot?sample=cutroom), compare the pilot cohorts. At month three, 21 of 30 podcast teams returned. Only 14 of 50 solo creators returned. Look at the active test for showing a finished vertical preview first.
3. Follow **Open launch plan** to [Launch](http://localhost:3000/launch?sample=cutroom). Activation means downloading a first clip. Only 72 of 576 signups got there. Ask “Where are people dropping off?” A goal of 20% means 116 first exports, 44 more than today. Adjusting the goal in the answer leaves the plan unchanged. Compare the first seven days of each campaign before assigning more budget.
4. In [Clip studio](http://localhost:3000/launch?sample=cutroom&tab=clips), compare six hooks across 15 clips. **Model costs** estimates a future month. The campaign table shows the measured sample week. Check **Readiness** and **Timeline** for the remaining work.
5. Open [the export issue](http://localhost:3000/issues/01950001-0000-7000-8000-000000000101?sample=cutroom) from Overview. Inspect the quotes, affected studios and v1.4.0 renderer change. Ask “Why are exports stuck at 92%?” to see the recorded cause, the four affected accounts and the next unfinished step. **View playbook** opens the full plan.
6. Review [the proposed changes](http://localhost:3000/ai/inbox?sample=cutroom) and the [weekly briefing](http://localhost:3000/briefing?sample=cutroom&cadence=weekly). Choose **Review** for **Group the 92% stalls under render timeouts**. Approval would categorize the reports. The renderer still needs a fix. Choose **Edit suggestion** to try another category, then **Discard edits** to leave the proposal as it was.

| Campaign | Spend | Visits | Signups | First exports | Paid | Cost per paid editor |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Raw podcast vs. final cut | $252 | 1,500 | 240 | 24 | 5 | $50.40 |
| Podcast editor search ads | $444 | 1,000 | 125 | 10 | 1 | $444.00 |
| Shared review links | $84 | 384 | 72 | 15 | 4 | $21.00 |
| One interview, three shorts | $120 | 956 | 139 | 23 | 8 | $15.00 |
| **Total** | **$900** | **3,840** | **576** | **72** | **18** | **$50.00** |

The 18 subscriptions add $522 in monthly recurring revenue, equivalent to $6,264 in annualized revenue. The $4,200 monthly budget covers four channels. The 20% activation threshold is the team's minimum for resuming promotion. The longer-term goal is 25%.

## Time windows

The live results change as activity leaves the seven-day window. Pivot Studio keeps the original diagnosis. To restore launch week on a disposable instance, `pnpm seed:cutroom --reset` **replaces all Cutroom sample data and edits**. Acme uses a separate workspace. The optional test command for a fresh sample is `PRODSPAN_CUTROOM_TEST=1 pnpm exec playwright test tests/e2e/cutroom.spec.ts`.

