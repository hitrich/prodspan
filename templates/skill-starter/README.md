# Extend a reasoning lens

Copy the skill folder under `packages/ai-expert/skills` with a folder name matching the frontmatter ID. Register the lens in `src/runtime/skills.ts`. Match the existing tool and output-card schemas. To add a seventh lens instead of replacing an existing module, extend the API, database and UI lens enums in a coordinated migration.

Run `pnpm --filter @prodspan/ai-expert skills:validate`. Add cases to the evaluation suite covering strong evidence, abstention and untrusted external context.

