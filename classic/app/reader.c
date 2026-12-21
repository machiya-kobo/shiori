/* reader.c: see reader.h. */
#include <Dialogs.h>
#include <Fonts.h>
#include <Memory.h>
#include <TextEdit.h>
#include <ToolUtils.h>
#include <stdio.h>
#include <string.h>

#include "../core/json.h"
#include "../core/notetext.h"
#include "../core/roman.h"
#include "draw.h"
#include "fetch.h"
#include "reader.h"
#include "theme.h"

#ifdef SHIORI_TALKIP                   /* Shiori Lite: a 512Ke with talkip in the app */
#define MAX_READERS 1
#define MAX_REPLY (48L * 1024L)
#else
#define MAX_READERS 3
#define MAX_REPLY (192L * 1024L)
#endif
#define HEAD_H 34                       /* title and place */
#define STATUS_H 15
#define MARGIN 10
#ifdef SHIORI_TALKIP
#define MAX_RUNS 1000
#define HREF_CAP (16L * 1024L)          /* a part of a list of links: each part's own length bounds it */
#else
#define MAX_RUNS 3000
#define HREF_CAP (16L * 1024L)
#endif
#define FIND_DIALOG 129
#define NAV_LEN 96                      /* a link to another part */

enum { kReturnKey = 0x0D, kEnterKey = 0x03, kUp = 0x1E, kDown = 0x1F, kHome = 0x01, kEnd = 0x04,
	kPageUp = 0x0B, kPageDown = 0x0C, kSpace = 0x20 };

typedef struct TextLine {
	long start, end;        /* into the text */
	short height, ascent;
	short indent;
} TextLine;

typedef struct Reader {
	WindowPtr win;
	Fetch fetch;            /* stays put: the reader is a non-relocatable block */
	Boolean loading;
	char kind;              /* LROW_NOTE or LROW_PAGE */
	Boolean fromKura;       /* a note read from Kura's /api/note; else Hister's readable copy */
	char title[100];        /* Mac Roman */
	char place[64];
	char *url;              /* the note's or page's own address (UTF-8), however long: a pointer block */
	char path[160];         /* a note's path and vault, to ask again for another part */
	char vault[48];
	int part, parts;        /* mac-bridge's parts (1 of 1 when it gives none) */
	Handle text;            /* Mac Roman */
	long textLen;
	Handle runs;            /* NoteRun[runCount] */
	int runCount;
	Handle hrefs;
	Handle lines;           /* TextLine[lineCount] */
	long lineCount;
	long top;               /* the first line shown */
	ControlHandle bar;
	Rect textRect;
	char status[200];
	char link[256];         /* the last link clicked (UTF-8), for Copy Link */
	long foundStart, foundEnd;
	Boolean active;
} Reader;

static Reader *gReaders[MAX_READERS];
static ShioriConfig gConfig;
static char gFind[64];                  /* the last Find's text (Mac Roman) */
static Reader *gTracking;
static short gTextSize = 12;

static Reader *Find(WindowPtr w)
{
	int i;
	for (i = 0; i < MAX_READERS; i++)
		if (gReaders[i] != NULL && gReaders[i]->win == w)
			return gReaders[i];
	return NULL;
}

Boolean IsReaderWindow(WindowPtr w)
{
	return w != NULL && Find(w) != NULL;
}

/* -- styles ---------------------------------------------------------------------------------- */

static void UseStyle(unsigned char style)
{
	Style face = 0;

	if (style & STYLE_CODE) {
		TextFont(kFontIDMonaco);
		TextSize(gTextSize >= 14 ? 12 : 9);
	} else {
		TextFont(kFontIDGeneva);
		TextSize((short) ((style & STYLE_HEADING) ? gTextSize + 2 : gTextSize));
	}
	if (style & (STYLE_BOLD | STYLE_HEADING | STYLE_SUBHEADING))
		face |= bold;
	if (style & (STYLE_ITALIC | STYLE_QUOTE))
		face |= italic;
	if (style & STYLE_LINK)
		face |= underline;
	TextFace(face);
}

static NoteRun *Runs(Reader *r)
{
	return (NoteRun *) *r->runs;
}

/* The run holding text offset at, from a starting guess. */
static int RunAt(Reader *r, long at, int from)
{
	int i = from < 0 ? 0 : from;
	NoteRun *runs = Runs(r);

	while (i + 1 < r->runCount && runs[i + 1].offset <= at)
		i++;
	while (i > 0 && runs[i].offset > at)
		i--;
	return i;
}

/* Width of text [start, end) in its runs' styles. */
static short SpanWidth(Reader *r, long start, long end, int *runHint)
{
	long w = 0, at = start;
	int i = RunAt(r, start, *runHint);
	NoteRun *runs;
	char *text = *r->text;

	while (at < end) {
		long stop = end;
		runs = Runs(r);
		if (i + 1 < r->runCount && runs[i + 1].offset < stop)
			stop = runs[i + 1].offset;
		UseStyle(runs[i].style);
		w += TextWidth(text, (short) at, (short) (stop - at));
		at = stop;
		if (at < end)
			i++;
	}
	*runHint = i;
	return (short) (w > 32000 ? 32000 : w);
}

/* -- layout ----------------------------------------------------------------------------------- */

static Boolean AddLine(Reader *r, long start, long end, short indent)
{
	TextLine line;
	int i;
	short asc = 0, desc = 0;
	FontInfo fi;
	NoteRun *runs;

	if (GetHandleSize(r->lines) < (r->lineCount + 1) * (long) sizeof(TextLine)) {
		SetHandleSize(r->lines, (r->lineCount + 64) * (long) sizeof(TextLine));
		if (MemError() != noErr)
			return false;
	}
	/* the line's height: the tallest style on it */
	i = RunAt(r, start, 0);
	do {
		runs = Runs(r);
		UseStyle(runs[i].style);
		GetFontInfo(&fi);
		if (fi.ascent > asc)
			asc = fi.ascent;
		if (fi.descent + fi.leading > desc)
			desc = (short) (fi.descent + fi.leading);
		i++;
	} while (i < r->runCount && Runs(r)[i].offset < end);
	if (start == end) {                 /* an empty line: half a body line */
		UseStyle(0);
		GetFontInfo(&fi);
		asc = (short) (fi.ascent / 2 + 1);
		desc = (short) (fi.descent);
	}
	line.start = start;
	line.end = end;
	line.ascent = asc;
	line.height = (short) (asc + desc + 1);
	line.indent = indent;
	((TextLine *) *r->lines)[r->lineCount++] = line;
	return true;
}

/* Wraps the text to the window's width: words where they fit, a long word cut. */
static void Layout(Reader *r)
{
	short width = (short) (r->textRect.right - r->textRect.left - 2 * MARGIN);
	long at = 0, len = r->textLen;
	int hint = 0;
	char *text;

	r->lineCount = 0;
	if (r->text == NULL)
		return;
	HLock(r->text);
	text = *r->text;
	while (at <= len) {
		long para = at, paraEnd = at;
		short indent;
		while (paraEnd < len && text[paraEnd] != '\n')
			paraEnd++;
		indent = (short) ((Runs(r)[RunAt(r, para, hint)].style & STYLE_QUOTE) ? 14 : 0);
		if (paraEnd == para) {
			if (!AddLine(r, para, para, 0))
				break;
		}
		while (para < paraEnd) {
			long lineEnd = para, lastBreak = -1, k;
			/* the longest run of words from para that fits */
			for (k = para; k <= paraEnd; k++) {
				if (k == paraEnd || text[k] == ' ') {
					if (SpanWidth(r, para, k, &hint) <= width - indent)
						lastBreak = k;
					else
						break;
				}
			}
			if (lastBreak > para) {
				lineEnd = lastBreak;
			} else {
				/* one word wider than the line: as many characters as fit */
				lineEnd = para + 1;
				while (lineEnd < paraEnd && SpanWidth(r, para, lineEnd + 1, &hint) <= width - indent)
					lineEnd++;
			}
			if (!AddLine(r, para, lineEnd, indent))
				break;
			para = lineEnd;
			while (para < paraEnd && text[para] == ' ')
				para++;
		}
		at = paraEnd + 1;
	}
	HUnlock(r->text);
}

/* -- drawing ----------------------------------------------------------------------------------- */

static short VisibleLines(Reader *r, long from)
{
	short h = 0, n = 0, view = (short) (r->textRect.bottom - r->textRect.top);
	TextLine *lines = (TextLine *) *r->lines;

	while (from + n < r->lineCount && h + lines[from + n].height <= view) {
		h += lines[from + n].height;
		n++;
	}
	return n;
}

static void DrawLine(Reader *r, long index, short y)
{
	TextLine line = ((TextLine *) *r->lines)[index];
	long at = line.start;
	int i = RunAt(r, at, 0);
	short x = (short) (r->textRect.left + MARGIN + line.indent);
	char *text = *r->text;

	MoveTo(x, (short) (y + line.ascent));
	while (at < line.end) {
		long stop = line.end;
		NoteRun run = Runs(r)[i];
		if (i + 1 < r->runCount && Runs(r)[i + 1].offset < stop)
			stop = Runs(r)[i + 1].offset;
		UseStyle(run.style);
		ThemeFore((run.style & STYLE_LINK) ? ROLE_ACCENT : ROLE_TEXT);
		DrawText(text, (short) at, (short) (stop - at));
		at = stop;
		i++;
	}
	ThemeNormal();
	if ((Runs(r)[RunAt(r, line.start, 0)].style & STYLE_QUOTE) && line.indent > 0) {
		/* a quote's bar */
		PenNormal();
		MoveTo((short) (r->textRect.left + MARGIN + 3), y);
		LineTo((short) (r->textRect.left + MARGIN + 3), (short) (y + line.height - 1));
	}
	/* a Find match on this line */
	if (r->foundEnd > r->foundStart && r->foundStart < line.end && r->foundEnd > line.start) {
		long s = r->foundStart > line.start ? r->foundStart : line.start;
		long e = r->foundEnd < line.end ? r->foundEnd : line.end;
		int hint = 0;
		Rect hit;
		short left = (short) (x + (s > line.start ? SpanWidth(r, line.start, s, &hint) : 0));
		short right = (short) (left + SpanWidth(r, s, e, &hint));
		SetRect(&hit, left, y, right, (short) (y + line.height));
		ThemeHilite(&hit);
	}
	TextFace(0);
}

static void DrawText_(Reader *r)
{
	RgnHandle clip = NewRgn();
	short y = r->textRect.top;
	long i;
	Rect rest;

	GetClip(clip);
	ClipRect(&r->textRect);
	EraseRect(&r->textRect);
	if (r->text != NULL) {
		HLock(r->text);
		for (i = r->top; i < r->lineCount && y < r->textRect.bottom; i++) {
			DrawLine(r, i, y);
			y += ((TextLine *) *r->lines)[i].height;
		}
		HUnlock(r->text);
	} else {
		TextFont(kFontIDGeneva);
		TextSize(12);
		MoveTo((short) (r->textRect.left + MARGIN), (short) (r->textRect.top + 20));
		DrawC(r->loading ? "Loading\311" : "");
	}
	(void) rest;
	SetClip(clip);
	DisposeRgn(clip);
}

static void DrawHead(Reader *r)
{
	Rect head = r->win->portRect;
	short width = (short) (head.right - head.left - 2 * MARGIN);

	head.bottom = HEAD_H;
	EraseRect(&head);
	TextFont(kFontIDGeneva);
	TextSize(12);
	TextFace(bold);
	MoveTo(MARGIN, 15);
	DrawFitted(r->title, width);
	TextFace(0);
	TextSize(9);
	MoveTo(MARGIN, 28);
	ThemeFore(ROLE_SECONDARY);
	DrawFitted(r->place, width);
	ThemeNormal();
	MoveTo(0, (short) (HEAD_H - 1));
	LineTo(r->win->portRect.right, (short) (HEAD_H - 1));
}

static void DrawStatus(Reader *r)
{
	Rect s = r->win->portRect;

	s.top = (short) (s.bottom - STATUS_H + 1);
	s.right = (short) (s.right - 15);
	EraseRect(&s);
	TextFont(kFontIDGeneva);
	TextSize(9);
	TextFace(0);
	MoveTo(MARGIN, (short) (s.bottom - 4));
	ThemeFore(ROLE_SECONDARY);
	DrawFitted(r->status, (short) (s.right - s.left - 2 * MARGIN));
	ThemeNormal();
	MoveTo(0, (short) (s.top - 1));
	LineTo((short) (r->win->portRect.right - 15), (short) (s.top - 1));
}

static void SetStatus(Reader *r, const char *s)
{
	GrafPtr old;

	strncpy(r->status, s, sizeof(r->status) - 1);
	r->status[sizeof(r->status) - 1] = '\0';
	GetPort(&old);
	SetPort(r->win);
	DrawStatus(r);
	SetPort(old);
}

static void DrawGrow(Reader *r)
{
	RgnHandle old = NewRgn();
	Rect box = r->win->portRect;

	GetClip(old);
	box.left = (short) (box.right - 15);
	box.top = (short) (box.bottom - 15);
	ClipRect(&box);
	DrawGrowIcon(r->win);
	SetClip(old);
	DisposeRgn(old);
}

static void SyncBar(Reader *r)
{
	long max = r->lineCount - VisibleLines(r, r->lineCount > 0 ? r->lineCount - 1 : 0);
	/* the last screenful: count back from the end */
	{
		short h = 0, view = (short) (r->textRect.bottom - r->textRect.top);
		long i = r->lineCount;
		while (i > 0 && h + ((TextLine *) *r->lines)[i - 1].height <= view) {
			h += ((TextLine *) *r->lines)[i - 1].height;
			i--;
		}
		max = i;
	}
	if (max < 0)
		max = 0;
	if (max > 32000)
		max = 32000;
	if (r->top > max)
		r->top = max;
	SetControlMaximum(r->bar, (short) max);
	SetControlValue(r->bar, (short) r->top);
	HiliteControl(r->bar, (r->active && max > 0) ? 0 : 255);
}

static void Relayout(Reader *r)
{
	Rect port = r->win->portRect, bar;

	SetRect(&r->textRect, 0, HEAD_H, (short) (port.right - 15), (short) (port.bottom - STATUS_H));
	SetRect(&bar, (short) (port.right - 15), (short) (HEAD_H - 1), (short) (port.right + 1), (short) (port.bottom - 14));
	HideControl(r->bar);
	MoveControl(r->bar, bar.left, bar.top);
	SizeControl(r->bar, (short) (bar.right - bar.left), (short) (bar.bottom - bar.top));
	ShowControl(r->bar);
	Layout(r);
	SyncBar(r);
}

void ReaderUpdate(WindowPtr w)
{
	Reader *r = Find(w);
	GrafPtr old;

	if (r == NULL)
		return;
	GetPort(&old);
	SetPort(w);
	BeginUpdate(w);
	DrawHead(r);
	DrawText_(r);
	DrawStatus(r);
	DrawControls(w);
	DrawGrow(r);
	EndUpdate(w);
	SetPort(old);
}

static void ScrollTo(Reader *r, long top)
{
	if (top < 0)
		top = 0;
	r->top = top;
	SyncBar(r);
	SetPort(r->win);
	DrawText_(r);
}

/* -- loading ----------------------------------------------------------------------------------- */

/* No room for the text: what was made goes, and the body stops saying Loading. */
static void NoMemory(Reader *r)
{
	if (r->text)
		DisposeHandle(r->text);
	if (r->runs)
		DisposeHandle(r->runs);
	if (r->hrefs)
		DisposeHandle(r->hrefs);
	r->text = r->runs = r->hrefs = NULL;
	SetStatus(r, "Not enough memory to read this: close a window, or search for less.");
	InvalRect(&r->textRect);
}

static void Loaded(Reader *r)
{
	long len, rawLen = 0, htmlLen, hrefCap;
	int runCap;
	const char *body, *raw = NULL;
	Handle html = NULL;
	NoteText t;

	r->loading = false;
	if (r->fetch.state != FETCH_DONE || r->fetch.head.status != 200) {
		char problem[160];
		long parts = 0;
		FetchProblem(&r->fetch, r->fromKura ? "Kura" : "Nogon", problem, (long) sizeof(problem));
		body = FetchBody(&r->fetch, &len);
		if (r->fetch.head.status == 400 && r->part > 1 && shiori_json_long_member(body, len, "parts", &parts))
			strcpy(problem, r->kind == LROW_NOTE ? "This note has changed: open it again." : "This page has changed: open it again.");
		FetchReset(&r->fetch);
		SetStatus(r, problem);
		InvalRect(&r->textRect);
		return;
	}
	body = FetchBody(&r->fetch, &len);
	{
		long n;
		r->parts = shiori_json_long_member(body, len, "parts", &n) && n >= 1 && n <= 9999 ? (int) n : 1;
		if (r->part > r->parts)
			r->part = r->parts;
	}
	if (!shiori_json_member(body, len, r->fromKura ? "html" : "content", &raw, &rawLen)) {
		FetchReset(&r->fetch);
		SetStatus(r, r->fromKura ? "Kura's answer had no note." : r->kind == LROW_NOTE ? "Nogon has no readable copy of this note."
			: "Nogon has no readable copy of this page.");
		InvalRect(&r->textRect);
		return;
	}
	/* the title (and a note's folder) as the reply has them */
	{
		const char *field;
		long fieldLen;
		char buf[200];
		if (shiori_json_member(body, len, "title", &field, &fieldLen) && fieldLen > 0) {
			json_decode(field, fieldLen, buf, (long) sizeof(buf));
			roman_from_utf8(buf);
			if (buf[0]) {
				unsigned char wt[64];
				size_t n = strlen(buf) > 63 ? 63 : strlen(buf);
				strncpy(r->title, buf, sizeof(r->title) - 1);
				wt[0] = (unsigned char) n;
				memcpy(wt + 1, buf, n);
				SetWTitle(r->win, wt);
			}
		}
		if (r->fromKura && shiori_json_member(body, len, "path", &field, &fieldLen) && fieldLen > 0) {
			char *slash;
			json_decode(field, fieldLen, buf, (long) sizeof(buf));
			slash = strrchr(buf, '/');
			if (slash != NULL) {
				*slash = '\0';
				roman_from_utf8(buf);
				strncpy(r->place, buf, sizeof(r->place) - 1);
			}
		}
		{
			Rect head = r->win->portRect;
			head.bottom = HEAD_H;
			InvalRect(&head);
		}
	}
	/* the HTML on its own, with links to the other parts at its ends (words: System 6's fonts have no arrows), then the reply goes, before the text is made */
	html = NewHandle(rawLen + 1 + 2 * NAV_LEN);
	if (html == NULL) {
		FetchReset(&r->fetch);
		NoMemory(r);
		return;
	}
	HLock(html);
	body = FetchBody(&r->fetch, &len);
	shiori_json_member(body, len, r->fromKura ? "html" : "content", &raw, &rawLen);
	{
		char nav[NAV_LEN];
		long at = 0;
		if (r->part > 1) {
			sprintf(nav, "<p><a href=\"shiori:part=%d\">Previous Part (%d of %d)</a></p>", r->part - 1, r->part - 1, r->parts);
			at = (long) strlen(nav);
			memcpy(*html, nav, (size_t) at);
		}
		htmlLen = at + json_decode(raw, rawLen, *html + at, rawLen + 1);
		if (r->part < r->parts) {
			sprintf(nav, "<p><a href=\"shiori:part=%d\">Next Part (%d of %d)</a></p>", r->part + 1, r->part + 1, r->parts);
			memcpy(*html + htmlLen, nav, strlen(nav) + 1);
			htmlLen += (long) strlen(nav);
		}
	}
	FetchReset(&r->fetch);

	/* a run starts at a tag (3 bytes at least) and a link's address is in the HTML, so neither needs more than
	   the HTML's own length allows: a small page takes little, and a part's links all fit */
	runCap = htmlLen / 3 + 2 < MAX_RUNS ? (int) (htmlLen / 3 + 2) : MAX_RUNS;
	hrefCap = htmlLen + 1 < HREF_CAP ? htmlLen + 1 : HREF_CAP;
	r->text = NewHandle(htmlLen + 2048);
	r->runs = NewHandle((long) runCap * (long) sizeof(NoteRun));
	r->hrefs = NewHandle(hrefCap);
	if (r->text == NULL || r->runs == NULL || r->hrefs == NULL) {
		DisposeHandle(html);
		NoMemory(r);
		return;
	}
	HLock(r->text);
	HLock(r->runs);
	HLock(r->hrefs);
	note_text_init(&t, *r->text, htmlLen + 2048, (NoteRun *) *r->runs, runCap, *r->hrefs, hrefCap, 1);
	shiori_note_html_to_text(*html, htmlLen, &t);
	HUnlock(r->text);
	HUnlock(r->runs);
	HUnlock(r->hrefs);
	DisposeHandle(html);
	r->textLen = t.textLen;
	r->runCount = t.runCount;
	SetHandleSize(r->text, r->textLen + 1);
	SetHandleSize(r->runs, (long) r->runCount * (long) sizeof(NoteRun));
	SetHandleSize(r->hrefs, t.hrefLen > 0 ? t.hrefLen : 1);
	SetPort(r->win);
	Relayout(r);
	InvalRect(&r->textRect);
	{
		/* a readable copy with no words (a page that is all script or images) still says something */
		long i;
		for (i = 0; i < r->textLen && (unsigned char) (*r->text)[i] <= ' '; i++)
			;
		if (i == r->textLen && r->parts <= 1) {
			SetStatus(r, r->kind == LROW_NOTE ? "This note has no text." : "Nogon kept no text for this page.");
			return;
		}
	}
	if (t.truncated)
		SetStatus(r, "Shown in part: too long for this Mac.");
	else if (r->parts > 1) {
		char s[40];
		sprintf(s, "Part %d of %d", r->part, r->parts);
		SetStatus(r, s);
	} else
		SetStatus(r, "");
}

Boolean ReaderPollAll(void)
{
	int i;
	Boolean busy = false;

	for (i = 0; i < MAX_READERS; i++) {
		Reader *r = gReaders[i];
		if (r == NULL || !r->loading)
			continue;
		if (FetchPoll(&r->fetch)) {
			busy = true;
			continue;
		}
		{
			GrafPtr old;
			GetPort(&old);
			SetPort(r->win);
			Loaded(r);
			SetPort(old);
		}
	}
	return busy;
}

static Boolean Start(Reader *r, const char *path, const char *vault, const char *url)
{
	/* encoded, a byte can take three; off the stack, as long as the address */
	long cap = 3L * (long) (strlen(path) + strlen(vault) + strlen(url)) + 100;
	char *target = NewPtr(cap);
	int ok;

	if (target == NULL)
		return false;
	if (r->fromKura)
		ok = shiori_kura_note_target(path, vault, target, cap);
	else
		/* another vault's note: its address never goes to Nogon */
		ok = (r->kind != LROW_NOTE || shiori_hister_note_shown(url)) && shiori_hister_preview_target(url, target, cap);
	/* through mac-bridge, a part at a time: a big page fits */
	if (ok && !gConfig.direct)
		ok = shiori_part_target(target, cap, r->part);
	if (ok)
		FetchStart(&r->fetch, &gConfig, r->fromKura ? gConfig.kura : gConfig.hister, target, MAX_REPLY, 0);
	DisposePtr(target);
	if (!ok)
		return false;
	r->loading = r->fetch.state != FETCH_FAILED;
	if (!r->loading) {
		char problem[160];
		FetchProblem(&r->fetch, r->fromKura ? "Kura" : "Nogon", problem, (long) sizeof(problem));
		strcpy(r->status, problem);
	} else {
		strcpy(r->status, "Loading\311");
	}
	return true;
}

/* Another of the bridge's parts in the same window: the text goes, the part comes. */
static void ShowPart(Reader *r, int part)
{
	if (part < 1 || part > r->parts)
		return;
	if (r->text) {
		DisposeHandle(r->text);
		r->text = NULL;
	}
	if (r->runs) {
		DisposeHandle(r->runs);
		r->runs = NULL;
	}
	if (r->hrefs) {
		DisposeHandle(r->hrefs);
		r->hrefs = NULL;
	}
	r->textLen = 0;
	r->runCount = 0;
	r->foundStart = r->foundEnd = 0;
	r->part = part;
	SetPort(r->win);
	if (!Start(r, r->path, r->vault, r->url))
		strcpy(r->status, "Can't ask for this.");
	Relayout(r);
	ScrollTo(r, 0);
	InvalRect(&r->win->portRect);
}

Boolean ReaderOpen(const ShioriConfig *config, const ListRow *row)
{
	int slot;
	Reader *r;
	Rect bounds;
	unsigned char title[64];
	size_t n;

	gConfig = *config;
	for (slot = 0; slot < MAX_READERS && gReaders[slot] != NULL; slot++)
		;
	if (slot == MAX_READERS)
		return false;
	r = (Reader *) NewPtrClear(sizeof(Reader));
	if (r == NULL)
		return false;
	if ((r->url = ListRowURL(row)) == NULL) {
		DisposePtr((Ptr) r);
		return false;
	}
	r->kind = row->kind == LROW_NOTE ? LROW_NOTE : LROW_PAGE;
	/* notes from Hister (no Kura, or the person's choice): its readable copy, as a page's */
	r->fromKura = r->kind == LROW_NOTE && !shiori_notes_from_hister(&gConfig);
	strcpy(r->title, row->title);
	strcpy(r->place, row->place);
	strncpy(r->path, row->path, sizeof(r->path) - 1);
	strncpy(r->vault, row->vault, sizeof(r->vault) - 1);
	r->part = r->parts = 1;
	r->lines = NewHandle(0);
	SetRect(&bounds, (short) (16 + slot * 14), (short) (48 + slot * 14),
		(short) (qd.screenBits.bounds.right - 20 + slot * 4), (short) (qd.screenBits.bounds.bottom - 12));
	if (bounds.right > qd.screenBits.bounds.right - 4)
		bounds.right = (short) (qd.screenBits.bounds.right - 4);
	/* a larger screen: a page's width and a comfortable height, not the whole screen */
	if (bounds.right - bounds.left > 600)
		bounds.right = (short) (bounds.left + 600);
	if (bounds.bottom - bounds.top > 520)
		bounds.bottom = (short) (bounds.top + 520);
	n = strlen(row->title);
	if (n > 63)
		n = 63;
	title[0] = (unsigned char) n;
	memcpy(title + 1, row->title, n);
	r->win = ThemeNewWindow(&bounds, title, 8 /* documentProc + zoom box */);
	if (r->win == NULL || r->lines == NULL) {
		if (r->win)
			DisposeWindow(r->win);
		if (r->lines)
			DisposeHandle(r->lines);
		DisposePtr(r->url);
		DisposePtr((Ptr) r);
		return false;
	}
	SetPort(r->win);
	/* hidden and empty until Relayout places it: made visible at the window's own bounds, it drew a scroll bar
	   the size of the screen (giant arrows) for a moment as the reader opened */
	{
		Rect none;
		SetRect(&none, 0, 0, 0, 0);
		r->bar = NewControl(r->win, &none, "\p", false, 0, 0, 0, scrollBarProc, 0);
	}
	r->active = true;
	gReaders[slot] = r;
	Relayout(r);
	if (!Start(r, r->path, r->vault, r->url))
		strcpy(r->status, "Can't ask for this.");
	return true;
}

const char *ReaderOpenProblem(void)
{
	int i;

	for (i = 0; i < MAX_READERS; i++)
		if (gReaders[i] == NULL)
			return "Not enough memory to open this: close a window, or search for less.";
#ifdef SHIORI_TALKIP
	return "Shiori Lite reads one page at a time: close it first.";
#else
	return "Three readers are open: close one first.";
#endif
}

static void Dispose(Reader *r)
{
	int i;

	FetchReset(&r->fetch);
	if (r->text)
		DisposeHandle(r->text);
	if (r->runs)
		DisposeHandle(r->runs);
	if (r->hrefs)
		DisposeHandle(r->hrefs);
	if (r->lines)
		DisposeHandle(r->lines);
	DisposeWindow(r->win);
	for (i = 0; i < MAX_READERS; i++)
		if (gReaders[i] == r)
			gReaders[i] = NULL;
	DisposePtr(r->url);
	DisposePtr((Ptr) r);
}

void ReaderClose(WindowPtr w)
{
	Reader *r = Find(w);
	if (r != NULL)
		Dispose(r);
}

void ReaderCloseAll(void)
{
	int i;
	for (i = 0; i < MAX_READERS; i++)
		if (gReaders[i] != NULL)
			Dispose(gReaders[i]);
}

void ReaderStop(WindowPtr w)
{
	Reader *r = Find(w);
	if (r != NULL && r->loading)
		FetchCancel(&r->fetch);
}

void ReaderActivate(WindowPtr w, Boolean active)
{
	Reader *r = Find(w);

	if (r == NULL)
		return;
	r->active = active;
	SetPort(w);
	SyncBar(r);
	DrawGrow(r);
}

/* -- clicks and keys ------------------------------------------------------------------------------ */

static pascal void TrackBar(ControlHandle bar, short part)
{
	Reader *r = gTracking;
	long step = 0, page;

	if (r == NULL || part == 0)
		return;
	page = VisibleLines(r, r->top) - 1;
	if (page < 1)
		page = 1;
	switch (part) {
	case inUpButton: step = -1; break;
	case inDownButton: step = 1; break;
	case inPageUp: step = -page; break;
	case inPageDown: step = page; break;
	}
	(void) bar;
	ScrollTo(r, r->top + step);
}

/* The text offset under a point, or -1. */
static long OffsetAt(Reader *r, Point p)
{
	short y = r->textRect.top, x;
	long i, at;
	int hint = 0;
	TextLine line;

	for (i = r->top; i < r->lineCount; i++) {
		line = ((TextLine *) *r->lines)[i];
		if (p.v < y + line.height)
			break;
		y += line.height;
	}
	if (i >= r->lineCount)
		return -1;
	x = (short) (r->textRect.left + MARGIN + line.indent);
	if (p.h < x)
		return -1;
	for (at = line.start; at < line.end; at++)
		if (x + SpanWidth(r, line.start, at + 1, &hint) > p.h)
			return at;
	return -1;
}

void ReaderClick(WindowPtr w, EventRecord *e)
{
	Reader *r = Find(w);
	Point p = e->where;
	ControlHandle hit;
	short part;

	if (r == NULL)
		return;
	SetPort(w);
	GlobalToLocal(&p);
	part = FindControl(p, w, &hit);
	if (hit == r->bar && part != 0) {
		if (part == inThumb) {
			TrackControl(hit, p, NULL);
			ScrollTo(r, GetControlValue(hit));
		} else {
			gTracking = r;
			TrackControl(hit, p, NewControlActionUPP(TrackBar));
			gTracking = NULL;
		}
		return;
	}
	if (PtInRect(p, &r->textRect) && r->text != NULL) {
		long at;
		const char *href;
		NoteText t;
		HLock(r->text);
		at = OffsetAt(r, p);
		HUnlock(r->text);
		if (at < 0)
			return;
		/* the links' table, as notetext made it */
		memset(&t, 0, sizeof(t));
		HLock(r->runs);
		HLock(r->hrefs);
		t.runs = (NoteRun *) *r->runs;
		t.runCount = r->runCount;
		t.hrefs = *r->hrefs;
		t.textLen = r->textLen;
		href = note_link_at(&t, at);
		if (*href) {
			char path[200], vault[48], s[200];
			strncpy(r->link, href, sizeof(r->link) - 1);
			r->link[sizeof(r->link) - 1] = '\0';
			HUnlock(r->runs);
			HUnlock(r->hrefs);
			if (shiori_part_link(r->link) && !r->loading) {
				ShowPart(r, shiori_part_link(r->link));
				return;
			}
			if (r->kind == LROW_NOTE && shiori_note_link(r->link, r->url, path, (long) sizeof(path), vault,
					(long) sizeof(vault))) {
				ListRow row;
				/* another vault's note: with notes from Nogon it stays in Kura; read straight from Kura it would
				   cross the LAN in clear, and only Kura knows whether it's private (the bridge asks its own list) */
				if (!r->fromKura ? !shiori_hister_note_shown(r->link) : gConfig.direct && vault[0] && strcmp(vault, r->vault) != 0) {
					SetStatus(r, "A note from another vault stays in Kura.");
					return;
				}
				if (strlen(path) >= sizeof(row.path) || (!r->fromKura && strlen(r->link) >= sizeof(row.url))) {
					SetStatus(r, "This note's address is too long to open here.");
					return;
				}
				memset(&row, 0, sizeof(row));
				row.kind = LROW_NOTE;
				{
					/* the title until the note says: its name, without .md */
					char *slash = strrchr(path, '/');
					strncpy(row.title, slash ? slash + 1 : path, sizeof(row.title) - 1);
					if (strlen(row.title) > 3)
						row.title[strlen(row.title) - 3] = '\0';
					roman_from_utf8(row.title);
				}
				strcpy(row.place, "Notes");
				strncpy(row.url, r->link, sizeof(row.url) - 1);
				strcpy(row.path, path);
				strcpy(row.vault, vault);
				if (!ReaderOpen(&gConfig, &row))
					SetStatus(r, ReaderOpenProblem());
				return;
			}
			sprintf(s, "Link: %.150s (Copy Link copies it)", r->link);
			roman_from_utf8(s);
			SetStatus(r, s);
			return;
		}
		HUnlock(r->runs);
		HUnlock(r->hrefs);
	}
}

void ReaderKey(WindowPtr w, EventRecord *e)
{
	Reader *r = Find(w);
	char c = (char) (e->message & charCodeMask);
	long page;

	if (r == NULL)
		return;
	page = VisibleLines(r, r->top) - 1;
	if (page < 1)
		page = 1;
	switch (c) {
	case kUp: ScrollTo(r, r->top - 1); break;
	case kDown: ScrollTo(r, r->top + 1); break;
	case kPageUp: ScrollTo(r, r->top - page); break;
	case kPageDown: case kSpace: ScrollTo(r, r->top + page); break;
	case kHome: ScrollTo(r, 0); break;
	case kEnd: ScrollTo(r, r->lineCount); break;
	}
}

void ReaderGrow(WindowPtr w, Point where)
{
	Reader *r = Find(w);
	Rect limits;
	long size;

	if (r == NULL)
		return;
	SetRect(&limits, 240, 120, qd.screenBits.bounds.right, qd.screenBits.bounds.bottom);
	size = GrowWindow(w, where, &limits);
	if (size == 0)
		return;
	SetPort(w);
	SizeWindow(w, LoWord(size), HiWord(size), true);
	Relayout(r);
	InvalRect(&w->portRect);
}

void ReaderZoom(WindowPtr w, Point where, short part)
{
	Reader *r = Find(w);

	if (r == NULL)
		return;
	SetPort(w);
	if (!TrackBox(w, where, part))
		return;
	EraseRect(&w->portRect);
	ZoomWindow(w, part, true);
	Relayout(r);
	InvalRect(&w->portRect);
}

/* -- Find --------------------------------------------------------------------------------------------- */

static int Fold(int c)
{
	c &= 0xFF;
	if (c >= 'A' && c <= 'Z')
		return c + 32;
	switch (c) {                        /* Mac Roman's accented capitals */
	case 0x80: return 0x8A; case 0x81: return 0x8C; case 0x82: return 0x8D; case 0x83: return 0x8E;
	case 0x84: return 0x96; case 0x85: return 0x9A; case 0x86: return 0x9F;
	}
	return c;
}

static Boolean FindFrom(Reader *r, long from)
{
	long n = (long) strlen(gFind), i, k;
	char *text;

	if (n == 0 || r->text == NULL)
		return false;
	HLock(r->text);
	text = *r->text;
	for (i = from; i + n <= r->textLen; i++) {
		for (k = 0; k < n && Fold(text[i + k]) == Fold(gFind[k]); k++)
			;
		if (k == n)
			break;
	}
	HUnlock(r->text);
	if (i + n > r->textLen)
		return false;
	r->foundStart = i;
	r->foundEnd = i + n;
	/* show its line */
	for (k = 0; k < r->lineCount && ((TextLine *) *r->lines)[k].end <= i; k++)
		;
	if (k < r->top || k >= r->top + VisibleLines(r, r->top))
		r->top = k > 2 ? k - 2 : 0;
	ScrollTo(r, r->top);
	return true;
}

void ReaderFind(WindowPtr w)
{
	Reader *r = Find(w);
	DialogPtr d;
	short item = 0, type;
	Handle h;
	Rect box;
	unsigned char text[256];

	if (r == NULL)
		return;
	d = GetNewDialog(FIND_DIALOG, NULL, (WindowPtr) -1L);
	if (d == NULL)
		return;
	GetDialogItem(d, 4, &type, &h, &box);
	text[0] = (unsigned char) strlen(gFind);
	memcpy(text + 1, gFind, text[0]);
	SetDialogItemText(h, text);
	SelectDialogItemText(d, 4, 0, 32767);
	while (item != 1 && item != 2)
		ModalDialog(NULL, &item);
	if (item == 1) {
		GetDialogItemText(h, text);
		if (text[0] > sizeof(gFind) - 1)
			text[0] = sizeof(gFind) - 1;
		memcpy(gFind, text + 1, text[0]);
		gFind[text[0]] = '\0';
	}
	DisposeDialog(d);
	SetPort(w);
	if (item == 1 && gFind[0]) {
		if (!FindFrom(r, 0))
			SetStatus(r, "Not found.");
		else
			SetStatus(r, "");
	}
}

void ReaderFindAgain(WindowPtr w)
{
	Reader *r = Find(w);

	if (r == NULL || !gFind[0])
		return;
	SetPort(w);
	if (!FindFrom(r, r->foundEnd > 0 ? r->foundStart + 1 : 0))
		SetStatus(r, "No more.");
}

Boolean ReaderCanFindAgain(WindowPtr w)
{
	return Find(w) != NULL && gFind[0] != '\0';
}

void ReaderCopyLink(WindowPtr w)
{
	Reader *r = Find(w);
	const char *link;
	char *roman;

	if (r == NULL)
		return;
	link = r->link[0] ? r->link : r->url;
	if ((roman = NewPtr((long) strlen(link) + 1)) == NULL) {
		SetStatus(r, "Not enough memory to copy the link.");
		return;
	}
	strcpy(roman, link);
	roman_from_utf8(roman);
	ZeroScrap();
	PutScrap((long) strlen(roman), 'TEXT', roman);
	DisposePtr(roman);
	SetStatus(r, r->link[0] ? "Copied the link." : "Copied this page's address.");
}

void ReaderCopy(WindowPtr w)
{
	Reader *r = Find(w);

	if (r == NULL || r->text == NULL)
		return;
	ZeroScrap();
	HLock(r->text);
	PutScrap(r->textLen < 32000 ? r->textLen : 32000, 'TEXT', *r->text);
	HUnlock(r->text);
	SetStatus(r, r->textLen < 32000 ? "Copied the text." : "Copied the first 32,000 characters.");
}

void ReaderSetTextSize(short size)
{
	int i;

	gTextSize = size;
	for (i = 0; i < MAX_READERS; i++) {
		Reader *r = gReaders[i];
		if (r == NULL)
			continue;
		SetPort(r->win);
		Relayout(r);
		InvalRect(&r->win->portRect);
	}
}
