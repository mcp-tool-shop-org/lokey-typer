# Contributing to LoKey Typer

Thank you for contributing to LoKey Typer!

## Development Setup

1. Clone the repository and install dependencies using the committed lockfile (Node >= 22 recommended; CI runs on Node 22):

   ```bash
   npm ci
   cd site && npm ci && cd ..
   ```

2. Run the verification suite (content validation, sound-design gates, TypeScript typecheck, ESLint, Vitest unit/integration and `fast-check` property-based fuzz tests, coverage, and production build):

   ```bash
   npm run verify
   npm run lint
   npx tsc --noEmit
   ```

3. Verify dependency audit, architecture boundaries, and handbook build:

   ```bash
   npm audit --audit-level=high
   npx --yes @dogfood-lab/atlas@1.28.0 check
   cd site && npm run build && cd ..
   ```

4. On Windows, you can also run the desktop host unit tests:

   ```bash
   dotnet run --project desktop/LoKeyTyper.Tests/LoKeyTyper.Tests.csproj --configuration Release
   ```

## Pull Request Guidelines

- Follow the module import boundaries documented in [modular.md](modular.md): `src/features/**` must import only from `@lib`, `@content`, `@app`, or feature-local modules.
- Keep `npm run lint`, `npx tsc --noEmit`, and `npm run verify` green with zero errors or warnings.
- Add or update unit tests and `fast-check` property-based fuzz tests in `tests/` for any new or modified domain logic.
- If you reorganize top-level boundaries, update [atlas/boundaries.yaml](atlas/boundaries.yaml) and regenerate `atlas/` via `npx --yes @dogfood-lab/atlas@1.28.0 map`.
- Never commit secrets, tokens, credentials, local machine paths, or personal information.
- Do not open public issues for security vulnerabilities; report them privately via [SECURITY.md](SECURITY.md).
