// Local reproduction of the reporter's proposed patch, not a claimed upstream release.
// Match exactly the pinned ESM module; fail if this changes.
module.exports = function(source) {
  const needle = 'function isModuleNotFoundError(error) {';
  if (source.split(needle).length !== 2) throw new Error('Unexpected upstream classifier source');
  return source.replace(needle, needle + '\n  if (error?.name === "ChunkLoadError") return true;');
};
