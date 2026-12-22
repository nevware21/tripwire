# Migrating from Node.js Native Assert to Tripwire

This guide helps you migrate from Node.js's built-in `assert` module to [Tripwire](https://github.com/nevware21/tripwire). It explains key differences, provides migration strategies, and is designed for both human readers and GitHub Copilot-assisted migrations.

---

## 1. Overview

Tripwire provides a comprehensive assertion library that works across Node.js, browser, and web worker environments. While it shares many similarities with Node.js's native `assert` module, there are important behavioral differences to be aware of when migrating.

### Why Migrate to Tripwire?

- **Cross-environment support**: Works seamlessly in Node.js, browsers, and web workers
- **Fluent API**: Provides both `assert` and `expect` styles for more expressive tests
- **Consistent behavior**: Same assertion semantics across all environments
- **Enhanced features**: Additional assertions not available in Node.js native assert

---

## 2. Quick Start

### Install Tripwire

```bash
npm install @nevware21/tripwire --save-dev
```

**Recommended version range:**
```json
{
  "devDependencies": {
    "@nevware21/tripwire": ">= 0.1.8 < 2.x"
  }
}
```

### Update Imports

Replace Node.js assert imports:
```diff
- const assert = require('assert');
- const assert = require('node:assert');
- import assert from 'assert';
- import assert from 'node:assert';
+ import { assert } from '@nevware21/tripwire';
```

---

## 3. Key Behavioral Differences

### 3.1. `deepStrictEqual` - Behavior Change in v0.1.7

> **⚠️ IMPORTANT:** The behavior of `deepStrictEqual` changed in **v0.1.7** to match Node.js behavior.

#### Versions < 0.1.7 (Old Behavior)
Prior to v0.1.7, Tripwire's `assert.deepStrictEqual` required **exact instance identity** for objects:

```js
// Tripwire < 0.1.7 (OLD BEHAVIOR)
import { assert } from '@nevware21/tripwire';

const obj1 = { a: 1, b: 2 };
const obj2 = { a: 1, b: 2 };

assert.deepStrictEqual(obj1, obj2); // ❌ FAILED - different instances
```

#### Versions >= 0.1.7 (Current Behavior - Matches Node.js)
Starting in v0.1.7, Tripwire's `assert.deepStrictEqual` now performs **deep structural equality** with strict type checking, matching Node.js behavior:

```js
// Tripwire >= 0.1.7 and Node.js native assert
import { assert } from '@nevware21/tripwire';

const obj1 = { a: 1, b: 2 };
const obj2 = { a: 1, b: 2 };

assert.deepStrictEqual(obj1, obj2); // ✅ PASSES - same structure and values

const result = Object.assign({}, { a: 1 });
assert.deepStrictEqual(result, { a: 1 }); // ✅ PASSES - deep value equality

// Strict type checking still enforced
assert.deepStrictEqual({ a: 1 }, { a: "1" }); // ❌ FAILS - different types (number vs string)
```

#### Migration from Versions < 0.1.7

If you were using Tripwire < 0.1.7 and had changed `deepStrictEqual` to `deepEqual` as a workaround, you can now change them back:

```diff
// If you migrated from deepStrictEqual to deepEqual in older versions
const result = deepMerge({ a: 1 }, { b: 2 });
- assert.deepEqual(result, { a: 1, b: 2 });
+ assert.deepStrictEqual(result, { a: 1, b: 2 }); // Now works in v0.1.7+
```

#### Migration from Node.js

If you're migrating from Node.js to Tripwire >= 0.1.7, `deepStrictEqual` works the same way - **no changes needed**:

```js
// Works identically in both Node.js and Tripwire >= 0.1.7
const result = processData({ input: 'test' });
assert.deepStrictEqual(result, { output: 'processed' }); // ✅ PASSES
```

### 3.2. When to Use Each Assertion

| Assertion | Use Case | Node.js Behavior | Tripwire >= 0.1.7 Behavior |
|-----------|----------|------------------|---------------------------|
| `equal` | Loose equality (==) | Coerces types | Coerces types |
| `strictEqual` | Strict equality (===) | Same reference/value | Same reference/value |
| `deepEqual` | Deep structural equality with type coercion | Structural comparison with type coercion | Structural comparison with type coercion |
| `deepStrictEqual` | Deep strict equality | Structural + strict type check | **Structural + strict type check** (matches Node.js) |

**Note:** In Tripwire >= 0.1.7, `deepStrictEqual` now matches Node.js behavior exactly. Use it when you need deep structural comparison with strict type checking (e.g., `1` !== `"1"`).

### 3.3. `throws` and `rejects` - A String Is a Message to Match

Node.js reads a string given after the function, or after the error to match, as the message to fail with. Tripwire reads its arguments as Chai does: a string there is what the thrown error's message must contain, and the message to fail with comes after it. A call written for Node.js can therefore fail in Tripwire even though the right error was thrown:

```js
// Node.js: passes, and 'should throw a TypeError' is only the message to fail with
// Tripwire: fails, as 'Invalid input' does not contain 'should throw a TypeError'
assert.throws(() => {
    throw new TypeError('Invalid input');
}, TypeError, 'should throw a TypeError');

// Node.js: passes whatever is thrown, and 'should throw' is only the message to fail with
// Tripwire: fails, as 'Invalid input' does not contain 'should throw'
assert.throws(() => {
    throw new TypeError('Invalid input');
}, 'should throw');
```

In Tripwire, give the message to fail with fourth, with `null` for a criterion you do not need:

```js
assert.throws(() => {
    throw new TypeError('Invalid input');
}, TypeError, null, 'should throw a TypeError');

assert.throws(() => {
    throw new TypeError('Invalid input');
}, null, null, 'should throw');

// Or check the error's message as well
assert.throws(() => {
    throw new TypeError('Invalid input');
}, TypeError, 'Invalid input', 'should throw a TypeError');
```

A message after a RegExp is read the same way in both: `assert.throws(fn, /failed/, 'should fail')` checks the error's message against `/failed/` and fails with `'should fail'`. `assert.rejects` reads its arguments as `assert.throws` does.

`assert.doesNotThrow` and `assert.doesNotReject` read their arguments the same way, and there a call written for Node.js can **pass when it should fail**. The string is what the error's message must not contain, so a function that throws an error without those words passes:

```js
// Node.js: fails, as the function throws
// Tripwire: passes, as 'Invalid input' does not contain 'should not throw'
assert.doesNotThrow(() => {
    throw new TypeError('Invalid input');
}, 'should not throw');

// Node.js: fails, as the function throws a TypeError
// Tripwire: passes, as its message does not contain 'should not throw' either
assert.doesNotThrow(() => {
    throw new TypeError('Invalid input');
}, TypeError, 'should not throw');

// Node.js: fails, as the promise rejects
// Tripwire: passes, for the same reason
await assert.doesNotReject(Promise.reject(new TypeError('Invalid input')), 'should not reject');
```

Give the message fourth here as well, so that the error fails the call:

```js
assert.doesNotThrow(fn, null, null, 'should not throw');
assert.doesNotThrow(fn, TypeError, null, 'should not throw a TypeError');
await assert.doesNotReject(promise, null, null, 'should not reject');
```

When migrating, check each `doesNotThrow` and `doesNotReject` given a string: in Tripwire it fails only for an error whose message contains that string.

---

## 4. API Compatibility

Most Node.js assert methods are supported in Tripwire with the same or similar behavior:

### 4.1. Supported Assertions

| Node.js Assert | Tripwire | Notes |
|----------------|----------|-------|
| `assert(value)` | `assert(value)` | Identical |
| `assert.ok(value)` | `assert.ok(value)` | Identical |
| `assert.equal(actual, expected)` | `assert.equal(actual, expected)` | Identical |
| `assert.notEqual(actual, expected)` | `assert.notEqual(actual, expected)` | Identical |
| `assert.strictEqual(actual, expected)` | `assert.strictEqual(actual, expected)` | Identical |
| `assert.notStrictEqual(actual, expected)` | `assert.notStrictEqual(actual, expected)` | Identical |
| `assert.deepEqual(actual, expected)` | `assert.deepEqual(actual, expected)` | Identical |
| `assert.notDeepEqual(actual, expected)` | `assert.notDeepEqual(actual, expected)` | Identical |
| `assert.deepStrictEqual(actual, expected)` | `assert.deepStrictEqual(actual, expected)` | ✅ **Identical in v0.1.7+** (structural + strict type check) |
| `assert.notDeepStrictEqual(actual, expected)` | `assert.notDeepStrictEqual(actual, expected)` | ✅ **Identical in v0.2.0+** |
| `assert.throws(fn, error?)` | `assert.throws(fn, error?)` | Similar (error messages may differ); a string is a message to match, not the message to fail with -- see [3.3](#33-throws-and-rejects---a-string-is-a-message-to-match) |
| `assert.doesNotThrow(fn)` | `assert.doesNotThrow(fn)` | Similar; a string is a message the error must not contain, so a Node.js-style message lets a function that throws pass -- see [3.3](#33-throws-and-rejects---a-string-is-a-message-to-match) |
| `await assert.rejects(asyncFn, error?)` | `await assert.rejects(asyncFn, error?)` | ✅ **Available in v0.2.0+** (same error matching as `throws`, including [3.3](#33-throws-and-rejects---a-string-is-a-message-to-match)) |
| `await assert.doesNotReject(asyncFn, error?)` | `await assert.doesNotReject(asyncFn, error?)` | ✅ **Available in v0.2.0+** (a Node.js-style message lets a promise that rejects pass, as for `doesNotThrow` -- see [3.3](#33-throws-and-rejects---a-string-is-a-message-to-match)) |
| `assert.match(string, regexp)` | `assert.match(string, regexp)` | Identical |
| `assert.doesNotMatch(string, regexp)` | `assert.notMatch(string, regexp)` | Renamed |
| `assert.fail(message)` | `assert.fail(message)` | Similar |
| `assert.ifError(value)` | `assert.ifError(value)` | Supported |

### 4.2. Type Checking Assertions

Tripwire provides additional type checking assertions not available in Node.js:

```js
import { assert } from '@nevware21/tripwire';

// Type checks
assert.isString("hello");
assert.isNumber(42);
assert.isBoolean(true);
assert.isObject({});
assert.isArray([]);
assert.isFunction(() => {});
assert.isNull(null);
assert.isUndefined(undefined);
assert.isNaN(NaN);
assert.isFinite(100);
```

### 4.3. Node.js Assertions Not (Yet) Available

The following Node.js assert methods are not currently available in Tripwire:

- `assert.doesNotMatch(string, regexp)` - Use `assert.notMatch(string, regexp)` or `expect(string).to.not.match(regexp)` instead (`assert.match` itself carries over unchanged)

---

## 5. Migration Examples

### 5.1. Basic Assertions

**Before (Node.js):**
```js
const assert = require('assert');

assert.ok(value);
assert.equal(actual, expected);
assert.strictEqual(actual, expected);
assert.notEqual(actual, unexpected);
```

**After (Tripwire):**
```js
import { assert } from '@nevware21/tripwire';

assert.ok(value);
assert.equal(actual, expected);
assert.strictEqual(actual, expected);
assert.notEqual(actual, unexpected);
```

### 5.2. Deep Equality

> **Note:** In Tripwire >= 0.1.7, `deepStrictEqual` works the same as Node.js - no migration needed!

**Node.js and Tripwire >= 0.1.7:**
```js
import { assert } from '@nevware21/tripwire';

const result = processData({ input: 'test' });
assert.deepStrictEqual(result, { output: 'processed' }); // ✅ Works in both!
```

**Alternative - Using expect API:**
```js
import { expect } from '@nevware21/tripwire';

const result = processData({ input: 'test' });
expect(result).to.deep.equal({ output: 'processed' });
```

**Using deepEqual for type coercion:**
```js
// Use deepEqual when you want loose type checking
assert.deepEqual({ a: 1 }, { a: "1" }); // ✅ PASSES (1 == "1")
assert.deepStrictEqual({ a: 1 }, { a: "1" }); // ❌ FAILS (1 !== "1")
```

### 5.3. Array Comparisons

> **Note:** In Tripwire >= 0.1.7, array comparisons work the same as Node.js!

**Node.js and Tripwire >= 0.1.7:**
```js
import { assert } from '@nevware21/tripwire';

const arr = [1, 2, 3];
assert.deepStrictEqual(arr, [1, 2, 3]); // ✅ Works in both!

// Type checking still enforced
assert.deepStrictEqual([1, 2], ["1", "2"]); // ❌ FAILS - different types
assert.deepEqual([1, 2], ["1", "2"]); // ✅ PASSES - loose equality
```

### 5.4. Object Merging/Transformation

> **Note:** In Tripwire >= 0.1.7, object transformations work the same as Node.js!

**Node.js and Tripwire >= 0.1.7:**
```js
import { assert } from '@nevware21/tripwire';

function mergeOptions(defaults, overrides) {
    return Object.assign({}, defaults, overrides);
}

const result = mergeOptions({ a: 1 }, { b: 2 });
assert.deepStrictEqual(result, { a: 1, b: 2 }); // ✅ Works in both!
```

### 5.5. Error Testing

**Before (Node.js):**
```js
const assert = require('assert');

assert.throws(() => {
    throw new TypeError('Invalid input');
}, TypeError);

assert.throws(() => {
    throw new Error('Something failed');
}, /failed/);
```

**After (Tripwire):**
```js
import { assert } from '@nevware21/tripwire';

assert.throws(() => {
    throw new TypeError('Invalid input');
}, TypeError);

assert.throws(() => {
    throw new Error('Something failed');
}, /failed/);
```

### 5.6. Using the Fluent Expect API

Tripwire also provides a fluent `expect` API that's more expressive:

```js
import { expect } from '@nevware21/tripwire';

// Type checking
expect(value).to.be.a.string();
expect(obj).to.be.an.object();
expect(arr).to.be.an.array();

// Equality
expect(actual).to.equal(expected);
expect(obj).to.deep.equal({ a: 1, b: 2 });
expect(value).to.strictly.equal(reference);

// Negation
expect(value).to.not.be.null();
expect(fn).to.not.throw();

// Error testing
expect(() => fn()).to.throw(TypeError);
expect(() => fn()).to.throw(/error message/);

// Properties
expect(obj).to.have.property('key');
expect(obj).to.have.property('key', value);

// Collections
expect(arr).to.include(item);
expect(arr).to.have.lengthOf(3);
```

---

## 6. Testing Strategy

### 6.1. Gradual Migration

1. **Install Tripwire** alongside Node.js assert
2. **Update imports** one test file at a time
3. **Run tests** and fix any failures (mostly `deepStrictEqual` → `deepEqual`)
4. **Review error messages** - they may differ from Node.js
5. **Remove Node.js assert** once migration is complete

### 6.2. Migration Strategy for Tripwire >= 0.1.7

**Good news:** If you're migrating from Node.js to Tripwire >= 0.1.7, `deepStrictEqual` works identically - **no changes needed**!

**Update imports only:**
```diff
- const assert = require('assert');
+ import { assert } from '@nevware21/tripwire';

// All deepStrictEqual calls work the same
assert.deepStrictEqual(obj1, obj2); // ✅ No changes needed
```

**Key differences to remember:**
- `deepStrictEqual`: Deep structural equality with strict type checking (1 !== "1")
- `deepEqual`: Deep structural equality with type coercion (1 == "1")

**Example:**
```js
import { assert } from '@nevware21/tripwire';

// Strict type checking
assert.deepStrictEqual({ a: 1 }, { a: 1 }); // ✅ PASSES
assert.deepStrictEqual({ a: 1 }, { a: "1" }); // ❌ FAILS - different types

// Loose type coercion
assert.deepEqual({ a: 1 }, { a: "1" }); // ✅ PASSES - 1 == "1"
```

### 6.3. Running Tests

After migration, test in all target environments:

```bash
# Node.js tests
npm run test:node

# Browser tests
npm run test:browser

# Worker tests
npm run test:worker

# All environments
npm run test
```

---

## 7. Migration with GitHub Copilot

GitHub Copilot can help automate the migration. Use these prompts:

### Basic Import Migration
```
Replace all Node.js 'assert' or 'node:assert' imports with '@nevware21/tripwire' imports.
All assertion calls work the same in Tripwire >= 0.1.7.
```

### For Tripwire < 0.1.7 Upgrades
```
We're upgrading from Tripwire < 0.1.7 to >= 0.1.7.
Find uses of assert.deepEqual that were changed from deepStrictEqual as a workaround.
Change them back to deepStrictEqual since v0.1.7 matches Node.js behavior.
```

### Full Migration to Expect
```
Convert Node.js assert style to Tripwire expect style:
- assert.equal(a, b) → expect(a).to.equal(b)
- assert.deepStrictEqual(a, b) → expect(a).to.deep.equal(b)
- assert.throws(fn, Error) → expect(fn).to.throw(Error)
Keep same test logic and behavior.
```

### Tips for Copilot
- Tripwire >= 0.1.7 `deepStrictEqual` works identically to Node.js
- Test in all environments after migration
- Check that error message assertions still work (they may need regex patterns)

---

## 8. Common Migration Patterns

> **Note:** In Tripwire >= 0.1.7, these patterns work identically to Node.js - no migration needed!

### Pattern 1: Object Factory Functions

**Node.js and Tripwire >= 0.1.7:**
```js
function createUser(name, age) {
    return { name, age };
}

assert.deepStrictEqual(createUser('Alice', 30), { name: 'Alice', age: 30 }); // ✅ Works!
```

### Pattern 2: Array Transformations

**Node.js and Tripwire >= 0.1.7:**
```js
const doubled = [1, 2, 3].map(x => x * 2);
assert.deepStrictEqual(doubled, [2, 4, 6]); // ✅ Works!
```

### Pattern 3: Spread Operator

**Node.js and Tripwire >= 0.1.7:**
```js
const merged = { ...defaults, ...overrides };
assert.deepStrictEqual(merged, { a: 1, b: 2 }); // ✅ Works!
```

### Pattern 4: Object.assign

**Node.js and Tripwire >= 0.1.7:**
```js
const result = Object.assign({}, obj1, obj2);
assert.deepStrictEqual(result, expected); // ✅ Works!
```

### Pattern 5: JSON Parse/Stringify

**Node.js and Tripwire >= 0.1.7:**
```js
const clone = JSON.parse(JSON.stringify(original));
assert.deepStrictEqual(clone, original); // ✅ Works!
```

---

## 9. Error Messages

Error messages in Tripwire may differ from Node.js assert. When testing error messages:

**Recommended approach (works in both):**
```js
// Use regex for error message matching
assert.throws(() => fn(), /expected error text/);
expect(() => fn()).to.throw(/expected error text/);
```

**Avoid (brittle):**
```js
// Don't match exact error messages
assert.throws(() => fn(), new Error('exact message'));
```

---

## 10. Advanced Features

Tripwire provides additional features not available in Node.js assert:

### Property Checking
```js
assert.hasProperty(obj, 'key');
assert.hasOwnProperty(obj, 'key');
assert.nestedProperty(obj, 'a.b.c');
```

### Collection Operations
```js
assert.includes(array, item);
assert.sameMembers(arr1, arr2);
assert.lengthOf(array, 5);
```

### Numeric Comparisons
```js
assert.isAbove(value, 10);
assert.isBelow(value, 100);
assert.isWithin(value, 10, 100);
assert.closeTo(value, expected, delta);
```

### Change Tracking
```js
assert.changes(() => obj.count++, obj, 'count');
assert.increases(() => obj.count++, obj, 'count');
assert.decreases(() => obj.count--, obj, 'count');
```

See the [Tripwire documentation](https://nevware21.github.io/tripwire/index.html) for complete API reference.

---

## 11. Troubleshooting

### Problem: Using Tripwire < 0.1.7

If you're using an older version of Tripwire (< 0.1.7), `deepStrictEqual` required instance identity.

**Solution:** Upgrade to Tripwire >= 0.1.7 for Node.js-compatible behavior:
```bash
npm install @nevware21/tripwire@latest --save-dev
```

### Problem: Error message tests are failing

**Solution:** Use regex patterns instead of exact error message strings:
```js
assert.throws(() => fn(), /error pattern/);
```

### Problem: Some Node.js assert features are missing

**Solution:** Use Tripwire's `assert`/`expect` APIs or custom assertions:
```js
// Use assert.match() / assert.notMatch() for regex matching
assert.match(string, /pattern/);
assert.notMatch(string, /other/);

// Use assert.rejects() / assert.doesNotReject() and await the result
await assert.rejects(fn, /error pattern/);
```

---

## 12. Best Practices

1. **Use `deepStrictEqual` for strict type checking** - In Tripwire >= 0.1.7, it works just like Node.js
   ```js
   assert.deepStrictEqual({ a: 1 }, { a: 1 }); // ✅ PASSES
   assert.deepStrictEqual({ a: 1 }, { a: "1" }); // ❌ FAILS - type mismatch
   ```
2. **Use `deepEqual` for loose type coercion** when you want `1 == "1"` to pass:
   ```js
   assert.deepEqual({ a: 1 }, { a: "1" }); // ✅ PASSES
   ```
3. **Use the `expect` API** for more expressive tests:
   ```js
   expect(result).to.deep.equal(expected);
   expect(value).to.be.a.string();
   ```
4. **Use regex for error message matching** instead of exact strings
5. **Test in all target environments** (Node.js, browser, worker)
6. **Leverage Tripwire's additional assertions** for cleaner test code

---

## 13. Summary: Migration Checklist

- [ ] Install `@nevware21/tripwire` >= 0.1.7 as a dev dependency
- [ ] Update imports from `assert`/`node:assert` to `@nevware21/tripwire`
- [ ] **No changes needed** for `deepStrictEqual` if using v0.1.7+ (it matches Node.js behavior)
- [ ] Use `deepEqual` when you need loose type coercion (e.g., `1 == "1"`)
- [ ] Update error message assertions to use regex patterns
- [ ] Test in all target environments (node, browser, worker)
- [ ] Consider migrating to the `expect` API for new tests
- [ ] Review and update any custom assertion helpers
- [ ] Remove `assert`/`node:assert` dependency once complete

---

## 14. References

- [Tripwire GitHub Repository](https://github.com/nevware21/tripwire)
- [Tripwire API Documentation](https://nevware21.github.io/tripwire/index.html)
- [Tripwire Core API Reference](https://nevware21.github.io/tripwire/typedoc/core/index.html)
- [Node.js Assert Documentation](https://nodejs.org/api/assert.html)
- [Change/Increase/Decrease Assertions Guide](../change-assertions.md)
- [Expression Adapter Guide](../expression-adapter.md)
- [Migrating from Chai](migrating-from-chai.md)

---

For questions or issues, open an [issue on GitHub](https://github.com/nevware21/tripwire/issues).
