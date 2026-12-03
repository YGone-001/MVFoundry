// Compatibility entry point.
//
// The validators moved into ./validation/* so each document family has its own
// file. This module stays as the single import path for callers and tests.
export * from './validation';
