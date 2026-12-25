# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Planned
- Initial project structure
- Basic README and documentation
- License file

---

## Release History

### v0.1.0 (Planned - Week 3)

**MVP Release**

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

### v0.2.0 (Planned - Week 6)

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

### v0.5.0 (Planned - Week 12)

#### Added
- oh-persist MVP (Persistor, Serializer, Strategy)
- C++ NAPI performance optimization
- Complete API reference
- Development guide
- 3+ practical samples

#### Changed
- Performance optimizations (state update <1ms)
- Documentation improvements

#### Fixed
- Memory leak in proxy handler
- Circular dependency detection

#### Metrics
- Unit test coverage: 80%+
- Sample: 3+ (Counter, Todo List, E-commerce)
- Lines of code: 5000+
- Performance: state update <1ms

---

### v1.0.0 (Planned - Week 16)

**Stable Release**

#### Added
- Complete documentation (API, Guide, Best Practices)
- Migration guide
- Performance benchmark suite
- XTS compatibility test
- Production-ready features

#### Changed
- API stabilization
- Documentation finalization

#### Metrics
- Unit test coverage: 80%+
- Sample: 3+
- Lines of code: 6000+
- Performance: all targets met
- XTS: passed

---

## Version Link Legend

- [Unreleased]: https://atomgit.com/dickeryang/oh-arsenal/compare/v0.1.0...HEAD
- v0.1.0: https://atomgit.com/dickeryang/oh-arsenal/releases/tag/v0.1.0
- v0.2.0: https://atomgit.com/dickeryang/oh-arsenal/releases/tag/v0.2.0
- v0.5.0: https://atomgit.com/dickeryang/oh-arsenal/releases/tag/v0.5.0
- v1.0.0: https://atomgit.com/dickeryang/oh-arsenal/releases/tag/v1.0.0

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