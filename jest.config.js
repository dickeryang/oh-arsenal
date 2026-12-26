/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/oh-inject', '<rootDir>/oh-state', '<rootDir>/oh-bridge', '<rootDir>/oh-persist', '<rootDir>/oh-core', '<rootDir>/oh-devtools'],
  testMatch: ['**/tests/**/*.test.ts'],
  collectCoverageFrom: ['**/src/**/*.ts'],
  coverageDirectory: 'coverage',
};