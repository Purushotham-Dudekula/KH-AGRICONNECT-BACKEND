# Controller Refactoring - Quick Reference

## TL;DR

- **Admin controllers:** 60% done, 4 hours remaining
- **Booking controllers:** 0% done (stubs only), 6 hours remaining
- **Total effort:** 12 hours to complete
- **All tests must pass:** 643 tests, no modifications needed

---

## Current File Sizes

| File | Lines | Status |
|------|-------|--------|
| `admin.controller.js` | 1,995 | ⚠️ 60% refactored, needs cleanup |
| `booking.controller.js` | 3,231 | ❌ Not refactored (stubs exist) |

---

## What's Done ✅

### Admin Sub-Controllers (Fully Functional)
- `admin.booking.controller.js` (103 lines)
- `admin.complaint.controller.js` (78 lines)
- `admin.dashboard.controller.js` (309 lines)
- `admin.operator.controller.js` (174 lines)
- `admin.payment.controller.js` (501 lines)
- `admin.user.controller.js` (92 lines)

### Booking Sub-Controllers (Stubs Only)
- `booking.create.controller.js` (5 lines) - Just re-exports
- `booking.lifecycle.controller.js` (13 lines) - Just re-exports
- `booking.payment.controller.js` (11 lines) - Just re-exports
- `booking.query.controller.js` (19 lines) - Just re-exports

---

## What Remains ⏳

### Admin (4 hours)

1. **Create `admin.auth.controller.js`** (1 hour)
   - Move: `createAdmin()`, `bootstrapSuperAdmin()`, `deactivateAdmin()`, `listAdmins()`, `listAdminActivity()`, `getAdminMe()`

2. **Extend `admin.payment.controller.js`** (1 hour)
   - Move: `upsertPricing()`, `listPricing()`, `upsertSeasonalPricing()`, `listSeasonalPricing()`, `deleteSeasonalPricing()`

3. **Extend `admin.operator.controller.js`** (1 hour)
   - Move: `listPendingTractors()`, `getSecureTractorDocument()`, `getSecureOperatorDocument()`, `verifyTractorDocument()`, `verifyOperatorDocuments()`

4. **Create `admin.system.controller.js`** (30 min)
   - Move: `listAdminAuditLogs()`, `broadcastNotification()`

5. **Delete duplicates** (30 min)
   - Remove ~600 lines of duplicate code from `admin.controller.js`

### Booking (6 hours)

1. **Create `booking/utils.js`** (1 hour)
   - Move all 16 helper functions

2. **Implement `booking.create.controller.js`** (1 hour)
   - Move: `createBooking()`, `estimateBooking()`

3. **Implement `booking.lifecycle.controller.js`** (1 hour)
   - Move: `respondToBooking()`, `startJob()`, `completeJob()`, `updateBookingProgress()`

4. **Implement `booking.payment.controller.js`** (1.5 hours)
   - Move: `payAdvance()`, `payRemaining()`, `cancelBooking()`, `getBookingRefundPreview()`

5. **Implement `booking.query.controller.js`** (1 hour)
   - Move: `listFarmerBookings()`, `listOperatorBookings()`, `getBookingDetails()`, `getBookingInvoice()`, `trackBooking()`, etc.

6. **Delete `booking.controller.js`** (30 min)
   - Verify all functions migrated, delete original file

---

## Quick Start

```bash
# 1. Create feature branch
git checkout -b feature/sprint2-controller-refactoring

# 2. Start with admin controllers (Phase 1)
# - Extend admin.payment.controller.js
# - Extend admin.operator.controller.js
# - Create admin.auth.controller.js
# - Create admin.system.controller.js
# - Remove duplicates

# 3. Test admin controllers
npm test -- __tests__/controllers/admin

# 4. Refactor booking controllers (Phase 2)
# - Create booking/utils.js
# - Implement each booking sub-controller
# - Delete booking.controller.js

# 5. Test booking controllers
npm test -- __tests__/controllers/booking

# 6. Run full test suite
npm test

# 7. Update README
# - Document new structure
# - Add architecture section

# 8. Create PR
git add .
git commit -m "refactor: break down monolithic controllers into domain-specific sub-controllers"
git push origin feature/sprint2-controller-refactoring
```

---

## File Header Comments

Add to each new/modified controller:

```javascript
// Handles [domain] operations for the [entity] lifecycle.
```

Examples:
- `// Handles admin authentication and super admin operations`
- `// Handles booking creation and cost estimation`
- `// Handles payment operations and cancellations`

---

## Testing Checklist

After each phase:
- [ ] Run relevant test suite
- [ ] All tests pass
- [ ] No new warnings/errors
- [ ] Commit changes

Final:
- [ ] Run full test suite (`npm test`)
- [ ] All 643 tests pass
- [ ] No test modifications needed
- [ ] README updated

---

## Common Pitfalls

### ❌ Don't:
- Modify business logic
- Change function signatures
- Update test files
- Create circular dependencies
- Skip testing between phases

### ✅ Do:
- Move functions as-is
- Copy all imports
- Test after each phase
- Keep commits atomic
- Document changes

---

## File Organization

### Target Structure

```
src/controllers/
├── admin/
│   ├── index.js (optional re-export)
│   └── utils.js (optional shared helpers)
├── admin.auth.controller.js
├── admin.booking.controller.js
├── admin.complaint.controller.js
├── admin.dashboard.controller.js
├── admin.operator.controller.js
├── admin.payment.controller.js
├── admin.system.controller.js
├── admin.user.controller.js
├── booking/
│   ├── index.js (optional re-export)
│   └── utils.js (shared helpers)
├── booking.create.controller.js
├── booking.lifecycle.controller.js
├── booking.payment.controller.js
└── booking.query.controller.js
```

---

## Documentation

- **Detailed Plan:** `SPRINT2_REFACTORING_ACTION_PLAN.md`
- **Current Status:** `SPRINT2_CONTROLLER_REFACTORING_STATUS.md`
- **Summary:** `SPRINT2_SUMMARY.md`
- **This File:** `CONTROLLER_REFACTORING_QUICK_REF.md`

---

## Success Metrics

- ✅ All files <1000 lines (target <600)
- ✅ All 643 tests pass
- ✅ No logic changes
- ✅ Clean git history
- ✅ README updated

---

## Timeline

| Phase | Time | Cumulative |
|-------|------|------------|
| Admin refactoring | 4 hours | 4 hours |
| Booking refactoring | 6 hours | 10 hours |
| Testing & docs | 2 hours | 12 hours |

---

## Need Help?

1. Read the detailed action plan
2. Check the status document
3. Review this quick reference
4. Ask the team

---

**Last Updated:** Sprint 2 Analysis
**Status:** Ready to execute
**Estimated Completion:** 12 hours
