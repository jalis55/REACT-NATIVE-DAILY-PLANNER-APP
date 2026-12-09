const { getDefaultConfig } = require('expo/metro-config')
const expoTransformer = require(getDefaultConfig(__dirname + '/..').transformer.babelTransformerPath)

exports.transform = (args) => {
  if (args.filename.replaceAll('\\', '/').endsWith('/expo-sqlite/web/WorkerChannel.ts')) {
    // SDK 57.0.3 writes a 32-bit byte count into a single byte. Queries
    // returning more than 255 bytes then decode truncated JSON in browsers.
    const src = args.src
      .replace('resultArray.set(new Uint32Array([length]), 0);', 'new Uint32Array(resultBuffer, 0, 1)[0] = length;')
      .replace('serialize({ error }) : serialize({ result })', 'serialize({ error: error.message }) : serialize({ result })')
      .replace('self.postMessage({ id, error });', 'self.postMessage({ id, error: error?.message });')
    return expoTransformer.transform({ ...args, src })
  }
  return expoTransformer.transform(args)
}
