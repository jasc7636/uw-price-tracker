// Fails when a component style uses a raw colour or length instead of a token.
// Raw values belong in src/styles/themes/ and src/styles/tokens/ only.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const RAW = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(|(?<![\w$-])\d*\.?\d+(?:px|rem|em|vh|vw|ms|s)\b/

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* files(path)
    else if (entry.name.endsWith('.module.scss')) yield path
  }
}

let problems = 0
for (const file of files('src')) {
  const lines = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n')
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '')
    if (RAW.test(code)) {
      problems++
      console.error(`${file}:${i + 1}: raw value, use a token: ${code.trim()}`)
    }
  })
}
if (problems) process.exit(1)
console.log('style tokens ok')
