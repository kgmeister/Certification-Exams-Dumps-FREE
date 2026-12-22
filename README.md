# Certification Exam Questions — Free Exam Dumps (Examtopics.com FREE Alternative)

Fetch available practice questions for a certification exam and turn them into a clean A4 PDF with answers, explanations, topics, and images.

[![GitHub stars](https://img.shields.io/github/stars/swarnava-dutta/Certification-Exams-Dumps-FREE?style=for-the-badge&logo=github&label=Stars)](https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/swarnava-dutta/Certification-Exams-Dumps-FREE?style=for-the-badge&logo=github&label=Forks)](https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE/forks)
[![GitHub issues](https://img.shields.io/github/issues/swarnava-dutta/Certification-Exams-Dumps-FREE?style=for-the-badge&logo=github&label=Issues)](https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE/issues)
[![Last commit](https://img.shields.io/github/last-commit/swarnava-dutta/Certification-Exams-Dumps-FREE?style=for-the-badge&logo=github&label=Updated)](https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE/commits/main)
[![MIT License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)

<a href="https://buymeacoffee.com/swarnava"><img src="assets/buy-me-a-coffee.svg" alt="Buy me a coffee" width="220"></a>

![Certification Exam Questions downloading AI-103 questions in Command Prompt](assets/terminal-demo.png)

If this project saves you time, [give it a star](https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE). It helps other learners find it.

## Features

- Finds an exam from its code, such as `AZ-900`, `AI-103`, `AIF-C01`, or `PL-300`
- Creates a print-ready PDF with questions, answer choices, correct answers, explanations, topics, and available images
- Keeps each question and its answer together where possible
- Resumes interrupted downloads instead of starting over
- Saves a PDF, a self-contained HTML page, a JSON file, or any mix of them
- Lets you save early, pause, or cancel with one key while it downloads
- Shows every option on screen, so there is nothing to memorize
- Reuses completed downloads for up to 10 days, then fetches fresh questions from the source
- Shows live progress, speed, elapsed time, and ETA
- Uses a gentle request rate of one request at a time
- Requires no npm packages

## Quick start on Windows

(Recommended)
<br />
Open Command Prompt and run:

```powershell
git clone https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE.git
cd Certification-Exams-Dumps-FREE
.\start.bat
```

Enter an exam code when prompted, then pick which files you want:

| Choice | File |
| --- | --- |
| `1` | PDF, best for reading and printing |
| `2` | HTML, opens in your browser |
| `3` | JSON, raw data for use in other apps |
| `Enter` | All three |

For more than one, type the numbers together. For example, `1 3` gives you the PDF and JSON. The files you pick are saved to:

```text
output/<EXAM-CODE>/<EXAM-CODE>.pdf
output/<EXAM-CODE>/<EXAM-CODE>.html
output/<EXAM-CODE>/<EXAM-CODE>.json
```

On the first run, `start.bat` checks for Node.js 20+ and Microsoft Edge or Google Chrome. If Node.js or a supported browser is missing, it uses `winget` to install what is needed.

No Git? [Download the ZIP](https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE/archive/refs/heads/main.zip), extract it, and double-click `start.bat`.

## Run a specific exam

Pass the exam code directly:

```powershell
.\start.bat AZ-900
```

If the same code exists under more than one provider, specify the provider:

```powershell
.\start.bat AIF-C01 --provider amazon
```

Download the exam again instead of reusing saved data:

```powershell
.\start.bat AZ-900 --refresh
```

Show the available options:

```powershell
.\start.bat --help
```

| Option | Purpose |
| --- | --- |
| `EXAM-CODE` | Download the exam, or continue where you paused |
| `--save-now` | Make files from saved progress without looking for more questions |
| `--refresh` | Start again from zero, replacing saved progress |
| `--clear` | Delete saved progress for this exam |
| `--clear-all` | Delete saved progress for every exam |
| `--list` | List saved progress |
| `--format LIST` or `-f LIST` | Pick the files to make, such as `--format pdf,json`. The default is all three |
| `--provider SLUG` or `-p SLUG` | Select a provider when a code is ambiguous |
| `--yes` or `-y` | Delete without asking |
| `--help` or `-h` | Show command help |

## Save early, pause, cancel, or delete

**While it downloads**, press one key. You don't need Enter.

| Key | What happens | Files made? | Progress kept? |
| --- | --- | --- | --- |
| `S` Save | Stops looking and makes your files from what you have. During the image step, skips the remaining images. | Yes | Yes |
| `P` Pause | Stops so you can continue later. Good for a low battery or a site that keeps blocking you. `Ctrl+C` does the same. | No | Yes |
| `C` Cancel | Asks first, then stops and deletes this exam's progress. | No | No |

**When you enter a code that has saved progress**, the app shows what it found and asks what to do:

| Choice | What happens |
| --- | --- |
| `Enter` | Continue, and look again for the missing questions |
| `S` | Make files now from the saved questions, with no more searching |
| `N` | Start a new download, replacing what is saved |
| `D` | Delete the saved progress |
| `B` | Go back |

**In the main menu**, type a letter instead of an exam code: `L` lists saved progress, `D` deletes it for one exam or all of them, `H` shows help, and `Q` quits.

**If a download fails**, the app tells you how many questions are safe, then lets you retry, save files from them, or stop and continue another time.

**If some questions can't be found**, the app gives up on its own and makes your files anyway. Files with missing questions end in `-partial`, such as `AZ-305-partial.pdf`, and the cover shows how many are included.

Deleting progress never deletes the files in `output/`.

## Manual setup

Install these first if `winget` is unavailable:

- [Node.js 20 or newer](https://nodejs.org/)
- Microsoft Edge or Google Chrome

Then run:

```powershell
node app.mjs AZ-900
```

No `npm install` step is required. If the browser is installed in a custom location, set its path for the current PowerShell session:

```powershell
$env:EXAM_BROWSER_PATH = "C:\Path\To\msedge.exe"
node app.mjs AZ-900
```

## How it works

1. Matches the exam code against the configured public catalog.
2. Downloads the available question pages and images at a controlled rate.
3. Saves progress under `.cache/` so an interrupted run can continue.
4. Checks that every question has text and an answer before creating the PDF.
5. Writes the files you picked, using Edge or Chrome in headless mode to render the A4 PDF.

Only the files you picked, plus the images the JSON refers to, are placed under `output/`. Working files stay under `.cache/`, and both directories are ignored by Git.

Cached questions expire 10 days after they were downloaded. Running the same exam again before expiry reuses the cache without extending its lifetime. At 10 days or later, the next run downloads fresh questions from the original site. Expired checkpoints are also ignored. Use `--refresh` to download again at any time.

## Run the checks

Run the offline checks:

```powershell
npm test
```

Run the PDF rendering check as well:

```powershell
npm run test:pdf
```

The PDF check requires Microsoft Edge or Google Chrome.

## FAQ

### Does it support every certification exam?

It works when the exam code is available in the public catalog. Exam availability can change.

### Does the PDF include answers and explanations?

Yes, when they are available in the source. A full PDF is refused when a question is missing its text or answer. A partial PDF leaves those questions out and lists their numbers in the terminal.

### Can an interrupted download continue?

Yes. Run the same exam code again and press Enter to continue. Saved progress lasts 10 days.

### Where are my files saved?

In `output/<EXAM-CODE>/`, as `<EXAM-CODE>.pdf`, `.html`, or `.json`, depending on what you picked. To get another format later, enter the same code again and pick it. The names end in `-partial` when some questions are missing.

### How do I report a problem or request an exam?

[Open a GitHub issue](https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE/issues) with the exam code, provider, command used, and the error message. Do not include private account or session data.

## Support the project

If this tool helped with your exam preparation, you can [buy me a coffee](https://buymeacoffee.com/swarnava).

## Contributing

Bug fixes and focused improvements are welcome. Fork the repository, create a branch, run `npm test`, and open a pull request describing what changed.

## Disclaimer

This project is for personal study. It is not affiliated with or endorsed by any certification provider. Question availability and accuracy can change, so confirm current objectives and policies with the official provider.

## License

Released under the [MIT License](LICENSE).

Built by [Swarnava Dutta](https://swarnava.dev). If it helped, [star the repository](https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE) and share it with someone preparing for an exam.
