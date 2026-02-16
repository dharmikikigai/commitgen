'use strict';

const { execSync, execFileSync } = require('child_process');
const readline = require('readline');
const { program } = require('commander');
const chalk = require('chalk');

function checkClaudeCLI() {
  try {
    execFileSync('claude', ['--version'], { stdio: 'pipe' });
  } catch (e) {
    console.error(chalk.red('Error: Claude Code CLI is not installed or not in PATH.'));
    console.error(chalk.dim('Install it from: https://docs.anthropic.com/en/docs/claude-code'));
    process.exit(1);
  }
}

function getStagedDiff() {
  try {
    const diff = execSync('git diff --cached', { encoding: 'utf-8' });
    return diff.trim();
  } catch (e) {
    console.error(chalk.red('Error: Not a git repository or git is not installed.'));
    process.exit(1);
  }
}

function buildPrompt(diff, short) {
  const format = short
    ? 'a single-line conventional commit message (type(scope): description). No body, no footer.'
    : `a conventional commit message with:
- A subject line in the format type(scope): description (max 72 chars)
- A blank line
- An optional body explaining what and why (wrap at 72 chars)

Only include a body if the changes are complex enough to warrant explanation.`;

  return `Based on the following git diff, generate ${format}

Use one of these types: feat, fix, docs, style, refactor, perf, test, build, ci, chore.
Only include a scope if it's clearly relevant.
Do NOT wrap the message in a code block or quotes. Output ONLY the raw commit message text, nothing else.

${diff}`;
}

function generateMessage(diff, short) {
  const prompt = buildPrompt(diff, short);
  try {
    const result = execFileSync('claude', ['-p', prompt], {
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024,
      timeout: 60000,
    });
    return result.trim();
  } catch (err) {
    if (err.killed) {
      throw new Error('Claude CLI timed out after 60 seconds.');
    }
    throw new Error('Claude CLI failed: ' + err.message);
  }
}

function formatBox(message) {
  const lines = message.split('\n');
  const maxLen = Math.max.apply(null, lines.map(function (l) { return l.length; }));
  const width = Math.min(Math.max(maxLen + 4, 40), 80);
  const top = chalk.cyan('\u256D' + '\u2500'.repeat(width - 2) + '\u256E');
  const bottom = chalk.cyan('\u2570' + '\u2500'.repeat(width - 2) + '\u256F');
  const empty = chalk.cyan('\u2502') + ' '.repeat(width - 2) + chalk.cyan('\u2502');

  const body = lines.map(function (line) {
    const padded = line.padEnd(width - 4);
    return chalk.cyan('\u2502') + '  ' + chalk.white(padded) + chalk.cyan('\u2502');
  });

  console.log();
  console.log(top);
  console.log(empty);
  body.forEach(function (l) { console.log(l); });
  console.log(empty);
  console.log(bottom);
  console.log();
}

function commitChanges(message) {
  try {
    execFileSync('git', ['commit', '-m', message], { stdio: 'inherit' });
    return true;
  } catch (e) {
    return false;
  }
}

function ask(rl, question) {
  return new Promise(function (resolve) {
    rl.question(question, function (answer) {
      resolve(answer.trim());
    });
  });
}

function promptUser(message, dryRun) {
  var rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  function showMenu() {
    console.log(chalk.bold('What would you like to do?'));
    console.log('  ' + chalk.cyan('1') + ' Commit');
    console.log('  ' + chalk.cyan('2') + ' Edit');
    console.log('  ' + chalk.cyan('3') + ' Regenerate');
    console.log('  ' + chalk.cyan('4') + ' Cancel');
  }

  return new Promise(function (resolve) {
    function loop() {
      showMenu();
      ask(rl, chalk.bold('> ')).then(function (answer) {
        switch (answer) {
          case '1':
          case 'commit':
            if (dryRun) {
              console.log(chalk.yellow('\n[dry-run] Would commit with message:'));
              console.log(chalk.dim(message));
            } else {
              var ok = commitChanges(message);
              if (ok) {
                console.log(chalk.green('\nCommit created successfully!'));
              } else {
                console.error(chalk.red('\nFailed to create commit.'));
              }
            }
            rl.close();
            resolve(null);
            break;

          case '2':
          case 'edit':
            ask(rl, chalk.bold('New commit message: ')).then(function (edited) {
              if (edited) {
                message = edited;
                formatBox(message);
              }
              loop();
            });
            break;

          case '3':
          case 'regenerate':
            rl.close();
            resolve('regenerate');
            break;

          case '4':
          case 'cancel':
            console.log(chalk.dim('\nCancelled.'));
            rl.close();
            resolve(null);
            break;

          default:
            console.log(chalk.yellow('Please enter 1-4 or the action name.'));
            loop();
            break;
        }
      });
    }

    loop();
  });
}

function run() {
  program
    .name('commitgen')
    .description('AI-powered commit message generator using Claude Code')
    .version('1.0.0')
    .option('-s, --short', 'Generate a short single-line commit message')
    .option('-d, --dry-run', 'Preview without actually committing')
    .parse();

  var opts = program.opts();

  checkClaudeCLI();

  var diff = getStagedDiff();
  if (!diff) {
    console.log(chalk.yellow('No staged changes found. Stage files with `git add` first.'));
    process.exit(0);
  }

  console.log(chalk.dim('Found staged changes (' + diff.split('\n').length + ' lines of diff)'));

  function generate() {
    console.log(chalk.cyan('Generating commit message with Claude...'));

    var message;
    try {
      message = generateMessage(diff, opts.short);
      console.log(chalk.green('Commit message generated'));
    } catch (err) {
      console.error(chalk.red(err.message));
      process.exit(1);
    }

    formatBox(message);

    promptUser(message, opts.dryRun).then(function (result) {
      if (result === 'regenerate') {
        generate();
      }
    });
  }

  generate();
}

module.exports = { run };
