# Contributing

## Branch naming convention

- `feature/KHA-{ticket}-short-description`
- `fix/KHA-{ticket}-short-description`
- `hotfix/KHA-{ticket}-description`

## Commit message format

`type(scope): description`

Examples:
- `fix(payment): correct refund calculation for partial payments`
- `feat(auth): add refresh token rotation`
- `chore(tests): add branch coverage for otp service`

## PR process

- All changes go through a PR - no direct push to main
- Minimum 1 reviewer approval required before merge
- CI must pass (all tests + coverage thresholds) before merge

## Protected branch setup (GitHub UI steps)

- Go to Settings > Branches > Add rule
- Branch name pattern: `main`
- Check: Require pull request before merging
- Check: Require status checks to pass
  - Select `test (18.x)` and `test (20.x)`
- Check: Require branches to be up to date before merging
- Check: Do not allow bypassing the above settings
