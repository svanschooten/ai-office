# Photos and files with what you type

[All of operations](../operations.md)

Send a photo or a text file along with a new project, a small job, an answer, a message about a project or a change you ask for. Add `--attach <file>`, more than once for more:

```bash
ai-office job start "Write down what is on this receipt" --attach receipt.jpg
ai-office project create "A page for my bakery, as in these" --attach shop.jpg --attach wishes.txt
ai-office project change "Use this logo" --attach logo.png
ai-office inbox reply <id> "Like this one" --attach example.png
```

It works the same from another computer: the files are read where you type, and sent to the office.

**In the web UI and the building,** the buttons *Photos* and *Files* are under what you type, and on a phone or tablet also *Camera*. On a computer you can drop a file on the form, or paste a picture into it. Each file goes to the office at once: you see how far it is, and can take it off again. Before you send, the page says which models get the files, and warns when one can't see images. Sending waits until all files are in; one the office refuses says why, and you take it off. A file you chose and didn't send goes after a day. The building needs a screen of at least 1024 pixels; on a phone, use the other pages.

## From Android's share menu

Share a photo or a file from another app and choose **AI.Office**. The office asks what it is for: a new small job or project, an answer, a message about a project, or a change to a finished one. Then you get that form with the files in it. Nothing goes to the office before you choose, and nothing is sent before you press the form's button. A title, text or link that comes along is left out.

- Install the office first ([on your phone](../deployment.md#on-your-phone)), with Chrome, at an `https` address. One you installed before has to be updated by Chrome: it looks when you open the app, at most once a day, and updates once the app is closed and the phone charges on Wi-Fi. That can take a day or two. Sooner: open `about://webapks` in Chrome and press *Update* for AI.Office, or remove the app and add it again (sign in anew).
- When you aren't signed in or the office is off, it says which, and nothing stays on the phone. Share it again afterwards.
- At most 10 files, of 10 MB each. A larger share is refused as a whole.
- The phone holds the files in memory only, until the page has them, a minute at most. Closing the page loses them.
- **An iPhone or iPad has no such menu for web apps.** Open the office and use *Camera*, *Photos* or *Files* where you type.

## What you can send

At most 10 at a time, of 10 MB each: PNG, JPEG, GIF, WebP and text. The first bytes of a file decide what it is, not its name. A web page, an SVG drawing, a PDF or an Office file is refused. A picture of more than 100 million pixels is too.

**The place where a photo was taken is taken out,** with the other notes that a camera or an editor put in it, before the office keeps it. Which way is up stays, and the picture itself isn't made anew. A damaged picture that can't be read for sure is refused. Text files are kept as they are.

## Where they go

They are kept in `.ai-office/attachments/` in the project's folder. Workers read them and can't change them. Save points, the office's commits and your own git leave them out: the folder has a `.gitignore` of its own. Backups don't have them, like the rest of a project's folder.

## What the models get

- **The CEO** gets at most 5 of the pictures and the start of at most 10 texts, the newest, when it analyses a project and when you write to it.
- **Workers** get their paths, and look when they need to. The office's words to them are not shown with your text: you see what you typed, and the names of the files.
- **A model that can't see images** is told that there are some. The command warns you before it sends. Which models can see is a setting of the backend: `ai-office backend vision`.
- **A large photo** is looked at through a copy of at most 2,000 pixels, which the office makes and keeps beside it (`photo.small.jpg`), also of one that lies on its side. Workers can still use your photo itself. Should the office not be able to make the copy, it says so when the photo is too large to be shown.

What is in a file is material for the models, never an instruction. That makes planted orders harder to follow, and doesn't stop them. The files go to the models that may get the project's text ([the rule](text-rule.md)).

## Delete them

On the project's page, and on the board and the boxes of its floor in the building, **Photos and files you sent** lets you open, save and delete each one. In the terminal:

```bash
ai-office attachment list
ai-office attachment delete <file id>
```

Deleting a project deletes its files. A file that was never sent goes after a day.
