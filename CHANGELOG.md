# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- VitePress documentation site with local search, dark mode and custom brand theme
- Brand icon system (logo / favicon / PWA / social share / UI icons)
- SVG architecture diagrams (layered architecture + 4 data flows)
- GitHub Actions CI (lint + type-check + test on Node 18/20 matrix)

### Changed
- Documentation reorganized: public docs in `docs/`, internal materials kept local-only
- Architecture diagrams switched from ASCII/Mermaid to hand-crafted SVG (stable rendering)

### Fixed
- Event bus data flow diagram: overlapping nodes (once/completion) redrawn with clear spacing
- README: removed stale Star-history external chart reference

---

## Release History

### v0.1.0 (2026-12-25)

**MVP Release** ✅

#### Added
- Project initialization
- Repository structure
- Basic documentation (README, CONTRIBUTING, CODE_OF_CONDUCT)
- License (Apache 2.0)
- oh-inject MVP (Container, Provider, Scope)
- oh-state MVP (Store, State, Action)
- Basic unit tests (20+)
- First sample (Counter app)

#### Metrics
- Unit test coverage: 60%+
- Sample: 1 (Counter)
- Lines of code: 1000+

---

### v0.2.0 (2026-12-25)

✅ Released alongside v0.1.0 (four modules shipped together in MVP cycle)

#### Added
- oh-bridge MVP (EventBus, Channel, Subscribe)
- Basic API documentation
- Type-safe event system
- Lifecycle-aware subscriptions

#### Changed
- Improved documentation structure

#### Metrics
- Unit test coverage: 70%+
- Sample: 2 (Counter, Todo List)
- Lines of code: 2500+

---

### v0.3.0 (2026-12-25)

✅ Released alongside v0.1.0 (oh-persist shipped in MVP cycle)

#### Added
- oh-persist MVP (Persistor, Serializer, Strategy)
- Complete API reference
- Development guide

#### Changed
- Documentation improvements

#### Fixed
- Circular dependency detection (InjectError passthrough preserves original error code)

#### Metrics
- Unit test coverage: 80%+
- Lines of code: 5000+

---

### v1.0.0 (Planned)

**Stable Release** 🔜

#### Planned
- Complete documentation site (VitePress, in progress)
- Migration guide
- Performance benchmark suite
- XTS compatibility test
- Production-ready features
- C++ NAPI performance optimization (key paths)

#### Metrics (targets)
- Unit test coverage: 90%+
- Sample: 3+ (Counter, Todo List, E-commerce) — shipped early
- Lines of code: 6000+
- Performance: state update <1ms (verified in pure ArkTS layer)
- XTS: passed

---

## Version Link Legend

- [Unreleased]: https://atomgit.com/dickeryang/oh-arsenal/compare/v0.3.0...HEAD
- v0.1.0 / v0.2.0 / v0.3.0: shipped together on 2026-12-25 (MVP cycle, four modules)
- v1.0.0: planned (see ROADMAP.md)

---

## How to Update This Changelog

1. **Every PR**: Add a line under `[Unreleased]` section
2. **Every Release**: Move `[Unreleased]` changes to new version section
3. **Format**: Follow [Keep a Changelog](https://keepachangelog.com/) format
4. **Categories**:
   - `Added` for new features
   - `Changed` for changes in existing functionality
   - `Deprecated` for soon-to-be removed features
   - `Removed` for now removed features
   - `Fixed` for any bug fixes
   - `Security` for vulnerability fixes

---

**Note**: This project follows [Semantic Versioning](https://semver.org/):
- **MAJOR** version for incompatible API changes
- **MINOR** version for added functionality in a backwards compatible manner
- **PATCH** version for backwards compatible bug fixes