# Sprint 2: Controller Refactoring - Action Plan

## Executive Summary

**Current State:**
- `admin.controller.js`: 1,995 lines (partially refactored, ~60% complete)
- `booking.controller.js`: 3,231 lines (NOT refactored, only stub files exist)

**Goal:**
- Break down monolithic controllers into maintainable sub-controllers (<500 lines each)
- Maintain 100% backward compatibility
- All 643 tests must pass without modification

---

## Detailed Status

### Admin Controllers: 60% Complete ✅

**What's Done:**
- ✅ `admin.booking.controller.js` (103 lines) - Fully migrated
- ✅ `admin.complaint.controller.js` (78 lines) - Fully migrated
- ✅ `admin.dashboard.controller.js` (309 lines) - Fully migrated
- ✅ `admin.operator.controller.js` (174 lines) - Fully migrated
- ✅ `admin.payment.controller.js` (501 lines) - Fully migrated
- ✅ `admin.user.controller.js` (92 lines) - Fully migrated

**What Remains in `admin.controller.js` (1,995 lines):**

1. **Super Admin Functions** (6 functions, ~200 lines):
   - `createAdmin()`
   - `bootstrapSuperAdmin()`
   - `deactivateAdmin()`
   - `listAdmins()`
   - `listAdminActivity()`
   - `getAdminMe()`

2. **Pricing Functions** (5 functions, ~250 lines):
   - `upsertPricing()`
   - `listPricing()`
   - `upsertSeasonalPricing()`
   - `listSeasonalPricing()`
   - `deleteSeasonalPricing()`

3. **Tractor/Operator Document Functions** (4 functions, ~300 lines):
   - `listPendingTractors()`
   - `getSecureTractorDocument()`
   - `getSecureOperatorDocument()`
   - `verifyTractorDocument()`
   - `verifyOperatorDocuments()`

4. **System Functions** (2 functions, ~100 lines):
   - `listAdminAuditLogs()`
   - `broadcastNotification()`

5. **Duplicate Functions** (already in sub-controllers, ~600 lines):
   - `verifyOperator()` - DUPLICATE (in admin.operator.controller.js)
   - `rejectOperator()` - DUPLICATE (in admin.operator.controller.js)
   - `verifyTractor()` - DUPLICATE (in admin.operator.controller.js)
   - `rejectTractor()` - DUPLICATE (in admin.operator.controller.js)
   - `listUsers()` - DUPLICATE (in admin.user.controller.js)
   - `blockUser()` - DUPLICATE (in admin.user.controller.js)
   - `listBookings()` - DUPLICATE (in admin.booking.controller.js)
   - `getLiveBookings()` - DUPLICATE (in admin.booking.controller.js)
   - `listComplaints()` - DUPLICATE (in admin.complaint.controller.js)
   - `respondComplaint()` - DUPLICATE (in admin.complaint.controller.js)
   - `getAdminDashboard()` - DUPLICATE (in admin.dashboard.controller.js)
   - `getAdminRevenueAnalytics()` - DUPLICATE (in admin.dashboard.controller.js)
   - `getAdminDemandAnalytics()` - DUPLICATE (in admin.dashboard.controller.js)
   - `processRefund()` - DUPLICATE (in admin.payment.controller.js)
   - `upsertCommission()` - DUPLICATE (in admin.payment.controller.js)
   - `getCommission()` - DUPLICATE (in admin.payment.controller.js)

6. **Helper Functions** (3 functions, ~30 lines):
   - `parsePagination()`
   - `shouldIncludeDemandLocations()`
   - `adminPublic()`

### Booking Controllers: 0% Complete ⚠️

**Current State:**
- `booking.controller.js` (3,231 lines) - Contains ALL logic
- Sub-controller files are just re-export stubs (5-19 lines each)

**Stub Files (need actual implementation):**
- `booking.create.controller.js` (5 lines) - Just re-exports
- `booking.lifecycle.controller.js` (13 lines) - Just re-exports
- `booking.payment.controller.js` (11 lines) - Just re-exports
- `booking.query.controller.js` (19 lines) - Just re-exports

---

## Action Plan

### Phase 1: Complete Admin Controller Refactoring (4 hours)

#### Task 1.1: Extend `admin.payment.controller.js` with Pricing Functions
**Time:** 1 hour

**Actions:**
1. Read pricing functions from `admin.controller.js` (lines ~640-800)
2. Append to `admin.payment.controller.js`
3. Update exports

**Functions to move:**
- `upsertPricing()`
- `listPricing()`
- `upsertSeasonalPricing()`
- `listSeasonalPricing()`
- `deleteSeasonalPricing()`

#### Task 1.2: Extend `admin.operator.controller.js` with Document Functions
**Time:** 1 hour

**Actions:**
1. Read document functions from `admin.controller.js` (lines ~1697-1950)
2. Append to `admin.operator.controller.js`
3. Update exports

**Functions to move:**
- `listPendingTractors()`
- `getSecureTractorDocument()`
- `getSecureOperatorDocument()`
- `verifyTractorDocument()`
- `verifyOperatorDocuments()`

#### Task 1.3: Create `admin.auth.controller.js` with Super Admin Functions
**Time:** 1 hour

**Actions:**
1. Create new file `src/controllers/admin.auth.controller.js`
2. Add file header comment: `// Handles admin authentication, super admin operations, and admin management`
3. Copy super admin functions from `admin.controller.js` (lines ~59-210, ~1642-1695)
4. Add required imports
5. Export functions

**Functions to move:**
- `createAdmin()`
- `bootstrapSuperAdmin()`
- `deactivateAdmin()`
- `listAdmins()`
- `listAdminActivity()`
- `getAdminMe()`

**Note:** This is separate from `adminAuth.controller.js` (which handles login/OTP). Consider merging or renaming for clarity.

#### Task 1.4: Create `admin.system.controller.js` with System Functions
**Time:** 30 minutes

**Actions:**
1. Create new file `src/controllers/admin.system.controller.js`
2. Add file header comment: `// Handles system-wide operations like audit logs and broadcasts`
3. Copy system functions from `admin.controller.js` (lines ~614-640, ~1159-1258)
4. Add required imports
5. Export functions

**Functions to move:**
- `listAdminAuditLogs()`
- `broadcastNotification()`

#### Task 1.5: Create `admin/index.js` Re-export File
**Time:** 30 minutes

**Actions:**
1. Create new file `src/controllers/admin/index.js`
2. Re-export all functions from sub-controllers
3. Update `admin.routes.js` to import from `admin/index.js` (optional, for cleaner imports)

**Example structure:**
```javascript
// src/controllers/admin/index.js
module.exports = {
  ...require('../admin.auth.controller'),
  ...require('../admin.booking.controller'),
  ...require('../admin.complaint.controller'),
  ...require('../admin.dashboard.controller'),
  ...require('../admin.operator.controller'),
  ...require('../admin.payment.controller'),
  ...require('../admin.system.controller'),
  ...require('../admin.user.controller'),
};
```

#### Task 1.6: Delete Duplicate Functions from `admin.controller.js`
**Time:** 30 minutes

**Actions:**
1. Remove all functions that have been migrated to sub-controllers
2. Keep only helper functions temporarily
3. Verify no orphaned code remains

#### Task 1.7: Run Tests
**Time:** 30 minutes

```bash
npm test -- __tests__/controllers/admin
```

All admin-related tests must pass.

---

### Phase 2: Refactor Booking Controller (6 hours)

#### Task 2.1: Create `booking/utils.js` with Helper Functions
**Time:** 1 hour

**Actions:**
1. Create new file `src/controllers/booking/utils.js`
2. Add file header comment: `// Shared utility functions for booking controllers`
3. Move all helper functions from `booking.controller.js`

**Functions to move:**
- `isPaidLikePaymentStatus()`
- `isProduction()`
- `buildPaymentLogContext()`
- `schedulePaymentRecoveryCheck()`
- `assertBookingTransition()`
- `logStatusTransition()`
- `round2()`
- `haversineKm()`
- `assertNotActionBlocked()`
- `assertPaymentNotTerminal()`
- `assertStatus()`
- `assertPaymentStatus()`
- `withStatusMessage()`
- `isFarmerActiveBookingDuplicateKey()`
- `isMachineSlotBookingDuplicateKey()`
- `parsePagination()`

#### Task 2.2: Implement `booking.create.controller.js`
**Time:** 1 hour

**Actions:**
1. Replace stub with actual implementation
2. Add file header comment: `// Handles booking creation and cost estimation`
3. Move functions from `booking.controller.js` (lines ~307-704, ~2992-3089)
4. Import utils from `booking/utils.js`

**Functions to move:**
- `createBooking()` (~400 lines)
- `estimateBooking()` (~100 lines)

#### Task 2.3: Implement `booking.lifecycle.controller.js`
**Time:** 1 hour

**Actions:**
1. Replace stub with actual implementation
2. Add file header comment: `// Handles booking lifecycle state transitions`
3. Move functions from `booking.controller.js` (lines ~705-1627)
4. Import utils from `booking/utils.js`

**Functions to move:**
- `respondToBooking()` (~260 lines)
- `startJob()` (~70 lines)
- `completeJob()` (~120 lines)
- `updateBookingProgress()` (~170 lines)

#### Task 2.4: Implement `booking.payment.controller.js`
**Time:** 1.5 hours

**Actions:**
1. Replace stub with actual implementation
2. Add file header comment: `// Handles booking payment operations`
3. Move functions from `booking.controller.js` (lines ~965-2355)
4. Import utils from `booking/utils.js`

**Functions to move:**
- `payAdvance()` (~470 lines)
- `payRemaining()` (~440 lines)
- `cancelBooking()` (~125 lines)
- `getBookingRefundPreview()` (~40 lines)

#### Task 2.5: Implement `booking.query.controller.js`
**Time:** 1 hour

**Actions:**
1. Replace stub with actual implementation
2. Add file header comment: `// Handles booking queries, listings, and tracking`
3. Move functions from `booking.controller.js` (lines ~2393-3151)
4. Import utils from `booking/utils.js`

**Functions to move:**
- `listFarmerBookings()` (~75 lines)
- `listOperatorBookings()` (~85 lines)
- `listMyFarmerBookings()` (~70 lines)
- `listMyOperatorBookings()` (~70 lines)
- `getBookingDetails()` (~60 lines)
- `getBookingInvoice()` (~245 lines)
- `trackBooking()` (~60 lines)

#### Task 2.6: Create `booking/index.js` Re-export File
**Time:** 30 minutes

**Actions:**
1. Create new file `src/controllers/booking/index.js`
2. Re-export all functions from sub-controllers
3. Update `booking.routes.js` to import from `booking/index.js` (optional)

**Example structure:**
```javascript
// src/controllers/booking/index.js
module.exports = {
  ...require('../booking.create.controller'),
  ...require('../booking.lifecycle.controller'),
  ...require('../booking.payment.controller'),
  ...require('../booking.query.controller'),
};
```

#### Task 2.7: Delete Original `booking.controller.js`
**Time:** 15 minutes

**Actions:**
1. Verify all functions have been migrated
2. Delete `booking.controller.js`
3. Update any remaining imports

#### Task 2.8: Run Tests
**Time:** 1 hour

```bash
npm test -- __tests__/controllers/booking
npm test -- __tests__/integration
```

All booking-related tests must pass.

---

### Phase 3: Final Cleanup & Testing (2 hours)

#### Task 3.1: Delete Original `admin.controller.js`
**Time:** 15 minutes

**Actions:**
1. Verify all functions have been migrated
2. Delete `admin.controller.js`
3. Update any remaining imports in routes

#### Task 3.2: Run Full Test Suite
**Time:** 1 hour

```bash
npm test
```

All 643 tests must pass.

#### Task 3.3: Update README Architecture Section
**Time:** 45 minutes

**Actions:**
1. Document new controller structure
2. Add file organization diagram
3. Update contribution guidelines

**Add to README:**
```markdown
## Controller Architecture

Controllers are organized by domain for maintainability:

### Admin Controllers
- `admin.auth.controller.js` - Admin authentication & super admin operations
- `admin.booking.controller.js` - Booking management & live tracking
- `admin.complaint.controller.js` - Complaint handling & responses
- `admin.dashboard.controller.js` - Analytics & dashboard statistics
- `admin.operator.controller.js` - Operator/tractor verification & documents
- `admin.payment.controller.js` - Payments, refunds, pricing, commission
- `admin.system.controller.js` - System operations & audit logs
- `admin.user.controller.js` - User management & blocking

### Booking Controllers
- `booking.create.controller.js` - Booking creation & cost estimation
- `booking.lifecycle.controller.js` - Status transitions & job lifecycle
- `booking.payment.controller.js` - Payment operations & cancellations
- `booking.query.controller.js` - Queries, listings, invoices, tracking
- `booking/utils.js` - Shared utilities & validators

Each controller file is <600 lines for easy navigation and code review.
```

---

## Testing Strategy

### Unit Tests
- Run after each phase
- Focus on affected controllers
- Verify no regressions

### Integration Tests
- Run after Phase 2 (booking refactor)
- Verify end-to-end flows still work
- Check payment/booking integration

### Full Test Suite
- Run at end of Phase 3
- All 643 tests must pass
- No test modifications required

---

## Risk Mitigation

### Risk 1: Circular Dependencies
**Mitigation:**
- Keep utils in separate files
- Use index.js for re-exports only
- Avoid cross-controller imports

### Risk 2: Missing Imports
**Mitigation:**
- Copy all require statements
- Verify each function's dependencies
- Run tests after each migration

### Risk 3: Test Failures
**Mitigation:**
- Test after each phase
- Keep git history clean
- Use feature branches

### Risk 4: Route Breakage
**Mitigation:**
- Maintain backward compatibility via index.js
- Update routes incrementally
- Verify all endpoints manually

---

## File Size Targets

| Controller | Current | Target | Status |
|------------|---------|--------|--------|
| `admin.auth.controller.js` | 0 | ~300 | ⏳ To create |
| `admin.booking.controller.js` | 103 | ~100 | ✅ Complete |
| `admin.complaint.controller.js` | 78 | ~80 | ✅ Complete |
| `admin.dashboard.controller.js` | 309 | ~300 | ✅ Complete |
| `admin.operator.controller.js` | 174 | ~500 | ⏳ Extend |
| `admin.payment.controller.js` | 501 | ~750 | ⏳ Extend |
| `admin.system.controller.js` | 0 | ~150 | ⏳ To create |
| `admin.user.controller.js` | 92 | ~100 | ✅ Complete |
| `booking.create.controller.js` | 5 | ~500 | ⏳ Implement |
| `booking.lifecycle.controller.js` | 13 | ~600 | ⏳ Implement |
| `booking.payment.controller.js` | 11 | ~1000 | ⏳ Implement |
| `booking.query.controller.js` | 19 | ~600 | ⏳ Implement |
| `booking/utils.js` | 0 | ~400 | ⏳ To create |

---

## Timeline

| Phase | Tasks | Time | Completion |
|-------|-------|------|------------|
| Phase 1 | Admin refactoring | 4 hours | ⏳ |
| Phase 2 | Booking refactoring | 6 hours | ⏳ |
| Phase 3 | Cleanup & docs | 2 hours | ⏳ |
| **Total** | | **12 hours** | |

---

## Success Criteria

- ✅ All controller files <1000 lines (target <600)
- ✅ All 643 tests pass
- ✅ No logic changes (pure structural refactor)
- ✅ Routes require zero changes
- ✅ README updated with new structure
- ✅ File-level comments added
- ✅ No circular dependencies
- ✅ Clean git history

---

## Next Steps

1. **Review this plan** with the team
2. **Create feature branch**: `feature/sprint2-controller-refactoring`
3. **Execute Phase 1** (admin controllers)
4. **Test & commit** after Phase 1
5. **Execute Phase 2** (booking controllers)
6. **Test & commit** after Phase 2
7. **Execute Phase 3** (cleanup)
8. **Create PR** with detailed description
9. **Code review** focusing on structure, not logic
10. **Merge** after approval

---

## References

- Sprint 2 Issue: Unmaintainable monolith
- Current Status: `SPRINT2_CONTROLLER_REFACTORING_STATUS.md`
- Test Suite: 643 tests across 129 test suites
- Coverage: ~71% statements, ~57% branches
