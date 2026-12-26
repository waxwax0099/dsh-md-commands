// Unit tests for the dsh-md-commands prompt renderer (dependency-free).
// Run from the plugin directory: node test/render-prompt.test.mjs
import assert from 'node:assert/strict';
import { _internals } from '../index.js';

const { renderPrompt, extractParams, tokenizeArgs } = _internals;

let passed = 0;
function check(label, actual, expected) {
  assert.equal(actual, expected, label);
  passed += 1;
}

// ---- legacy $ family: behavior must be unchanged ----
check('legacy $ARGUMENTS', renderPrompt('A $ARGUMENTS B', 'x y'), 'A x y B');
check('legacy ${ARGUMENTS}', renderPrompt('A ${ARGUMENTS} B', 'x'), 'A x B');
check('legacy $1/$2 with quotes', renderPrompt('$1 $2', '"a b" c'), 'a b c');
check('legacy $3 beyond last word', renderPrompt('$1 $3', 'a b'), 'a ');
check('legacy append', renderPrompt('P', 'x'), 'P\n\nx');
check('legacy append trims tail', renderPrompt('P\n', 'x'), 'P\n\nx');
check('legacy blank input, no append', renderPrompt('P', ''), 'P');
check('legacy $-only body suppresses append', renderPrompt('$1', 'a b'), 'a');
check('legacy $-family sees verbatim input', renderPrompt('$ARGUMENTS', 'k=v hello'), 'k=v hello');

// ---- {{input}} ----
check('{{input}} whole remaining', renderPrompt('总结：{{input}}', 'hello world'), '总结：hello world');
check('{{input}} verbatim without named declaration', renderPrompt('{{input}}', 'k=v hello'), 'k=v hello');
check('{{input|default}} used when blank', renderPrompt('问：{{input|帮我总结}}', '  '), '问：帮我总结');
check('{{input|default}} ignored when present', renderPrompt('问：{{input|帮我总结}}', '正文'), '问：正文');
check('{{ input }} tolerates spaces', renderPrompt('{{ input }}', 'x'), 'x');

// ---- named parameters ----
check('named extraction', renderPrompt('译成{{lang}}：{{input}}', 'lang=zh 你好 世界'), '译成zh：你好 世界');
check('quoted value', renderPrompt('目录 {{dir}} 尾部 {{input}}', 'dir="my folder" tail'), '目录 my folder 尾部 tail');
check('single-quoted value', renderPrompt('{{dir}}', "dir='a b'"), 'a b');
check('windows path value', renderPrompt('打开 {{path}}', 'path="C:\\a b\\c.txt"'), '打开 C:\\a b\\c.txt');
check('value containing =', renderPrompt('{{a}}', 'a=b=c'), 'b=c');
check('missing without default → empty', renderPrompt('译成{{lang}}', ''), '译成');
check('missing with default', renderPrompt('译成{{lang|en}}', ''), '译成en');
check('present empty value wins over default', renderPrompt('[{{lang|en}}]', 'lang='), '[]');
check('named-only body appends remainder', renderPrompt('译成{{lang}}', 'lang=zh 你好'), '译成zh\n\n你好');
check('named-only body blank remainder, no append', renderPrompt('译成{{lang}}', 'lang=zh'), '译成zh');
check('multiline remainder preserved', renderPrompt('{{lang}}\n{{input}}', 'lang=zh\n你好\n世界'), 'zh\n你好\n世界');
check('hyphenated name', renderPrompt('{{my-key}}', 'my-key=v'), 'v');
check('underscored name', renderPrompt('{{my_key}}', 'my_key=v'), 'v');
check('names are case-sensitive', renderPrompt('{{Lang|d}}', 'lang=zh'), 'd');
check('extraction engages regardless of match order', renderPrompt('{{input}} 译成{{lang}}', 'lang=zh hi'), 'hi 译成zh');
check('unknown named token is dropped from input', renderPrompt('{{lang}}{{input}}', 'lang=zh x=1 hi'), 'zhhi');
check('escaped braces stay literal', renderPrompt('\\{{lang}}', 'lang=zh'), '{{lang}}\n\nlang=zh');
check('escaped braces do not engage extraction', renderPrompt('\\{{lang}} {{input}}', 'k=v hello'), '{{lang}} k=v hello');

// ---- mixed families ----
check('mixed: $1 reads extracted remainder', renderPrompt('{{lang}} $1', 'lang=zh hello world'), 'zh hello');
check('mixed: $ARGUMENTS reads extracted remainder', renderPrompt('译 {{lang}} $ARGUMENTS', 'lang=zh 你好'), '译 zh 你好');
check('substituted text is not rescanned', renderPrompt('{{input}}', '{{lang}}'), '{{lang}}');

// ---- extractParams / tokenizeArgs direct checks ----
assert.deepEqual(extractParams('a=1 "quoted words" tail').rest, '"quoted words" tail');
assert.deepEqual(extractParams('a=1 "quoted words" tail').named.get('a'), '1');
assert.deepEqual(extractParams('k="abc'), { named: new Map(), rest: 'k="abc' });
assert.deepEqual(tokenizeArgs('"a b" c'), ['a b', 'c']);
passed += 4;

console.log(`OK: ${passed} assertions passed`);
