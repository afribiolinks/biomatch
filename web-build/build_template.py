"""Builds the BioMatch opportunity template (Excel) that the team fills in and admins import.

Run:  python3 web-build/build_template.py
Writes web/team/BioMatch-Opportunity-Template.xlsx (served from the Team Portal).

The column headers here are what the Team Portal importer reads (web/team/import.js),
and the dropdown lists come from web/shared/taxonomy.js, so the two never drift.
"""
import json
import re
from datetime import date
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "team" / "BioMatch-Opportunity-Template.xlsx"
ROWS = 500  # rows with dropdowns and checks

# --- vocabulary from web/shared/taxonomy.js (single source of truth) ---
tax = (ROOT / "web" / "shared" / "taxonomy.js").read_text()
def js_list(name):
    body = re.search(rf"export const {name} = (\[[\s\S]*?\]);", tax).group(1)
    return json.loads(body.replace("'", '"').replace(",\n]", "\n]"))
DISCIPLINES = ["All Life Sciences"] + js_list("DISCIPLINES")
TYPES = js_list("OPPORTUNITY_TYPES")
STAGES = js_list("CAREER_STAGES")

# (header, required, width, help text)
COLUMNS = [
    ("Title", True, 46, "Name of the opportunity exactly as on the official page."),
    ("Institution", True, 32, "Organisation offering it, e.g. EMBO, TWAS, Wellcome Sanger Institute."),
    ("Official URL", True, 44, "Link to the call on the institution's own website (starts with https://). Not a blog or aggregator."),
    ("Opportunity type", True, 24, "Pick from the list."),
    ("Deadline", True, 14, "Application deadline from the official page. Type it as a date, e.g. 31/03/2027."),
    ("Discipline 1", True, 34, "Main field. Choose 'All Life Sciences' if any life-science field can apply."),
    ("Discipline 2", False, 30, "Optional second field."),
    ("Discipline 3", False, 30, "Optional third field."),
    *[(s, False, max(15, len(s) + 4), f"Choose Yes if {s} applicants are eligible. Leave all five stage columns blank if every stage can apply.") for s in STAGES],
    ("Location", False, 26, "City and country, or 'Online'."),
    ("Funding", False, 30, "What is covered, e.g. 'Travel and accommodation'."),
    ("Eligibility", False, 40, "Who can apply, especially whether applicants from African countries are eligible."),
    ("Description", False, 50, "One or two sentences. Plain facts, no promotion."),
    ("Submitted by", False, 20, "Your name, so reviewers know who to ask."),
    ("Notes for reviewer", False, 36, "Anything the reviewer should check. Not shown to students."),
]

NAVY, GREY, INK = "0A2563", "D9DFE7", "1B2433"
ARIAL = "Arial"
thin = Side(style="thin", color="C3CBD6")

wb = Workbook()

# ---------------- Instructions ----------------
ins = wb.active
ins.title = "Instructions"
ins.sheet_view.showGridLines = False
ins.column_dimensions["A"].width = 3
ins.column_dimensions["B"].width = 26
ins.column_dimensions["C"].width = 90
r = 2
ins.cell(r, 2, "BioMatch opportunity template").font = Font(name=ARIAL, size=16, bold=True, color=NAVY); r += 1
ins.cell(r, 2, "Afribiolink Academy, a service of Afribiolink Scientific Limited. Template version 1.").font = Font(name=ARIAL, size=10, color="5A6577"); r += 2
steps = [
    "Fill in one opportunity per row on the 'Opportunities' sheet, starting at row 2.",
    "Columns marked with an asterisk (*) and a navy header are compulsory. Grey headers are optional.",
    "Use the dropdowns for type, discipline and career stage. Type the deadline as a date.",
    "Do not rename, reorder or delete the column headers. The import reads them by name.",
    "Save the file and send it to a BioMatch admin. The admin imports it in the Team Portal (Import from Excel).",
    "Imported rows become drafts. Each one still has to be opened, verified and published by a reviewer before students see it.",
]
for i, s in enumerate(steps, 1):
    ins.cell(r, 2, f"{i}.").font = Font(name=ARIAL, size=11, bold=True, color=NAVY)
    c = ins.cell(r, 3, s); c.font = Font(name=ARIAL, size=11, color=INK); c.alignment = Alignment(wrap_text=True, vertical="top")
    r += 1
r += 1
ins.cell(r, 2, "Legend").font = Font(name=ARIAL, size=12, bold=True, color=NAVY); r += 1
c = ins.cell(r, 2, "Title *"); c.font = Font(name=ARIAL, bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor=NAVY)
ins.cell(r, 3, "Compulsory column: every row must have a value.").font = Font(name=ARIAL, color=INK); r += 1
c = ins.cell(r, 2, "Location"); c.font = Font(name=ARIAL, bold=True, color=INK); c.fill = PatternFill("solid", fgColor=GREY)
ins.cell(r, 3, "Optional column: fill in if known.").font = Font(name=ARIAL, color=INK); r += 2

ins.cell(r, 2, "Columns").font = Font(name=ARIAL, size=12, bold=True, color=NAVY); r += 1
for h, req, _, help_ in COLUMNS:
    c = ins.cell(r, 2, f"{h} *" if req else h); c.font = Font(name=ARIAL, bold=req, color=INK)
    c2 = ins.cell(r, 3, help_); c2.font = Font(name=ARIAL, color=INK); c2.alignment = Alignment(wrap_text=True, vertical="top")
    r += 1
r += 1

ins.cell(r, 2, "Example row (for reference only; it is not imported)").font = Font(name=ARIAL, size=12, bold=True, color=NAVY); r += 1
example = {
    "Title": "EMBO Postdoctoral Fellowships", "Institution": "European Molecular Biology Organization (EMBO)",
    "Official URL": "https://www.embo.org/funding/fellowships-grants-and-career-support/postdoctoral-fellowships/",
    "Opportunity type": "Full Scholarship", "Deadline": date(2027, 2, 1), "Discipline 1": "All Life Sciences",
    "Postdoctoral": "Yes", "Location": "EMBO member states", "Funding": "Salary or stipend for up to 2 years",
    "Eligibility": "Postdocs moving to a lab in an EMBC member state; any nationality",
    "Submitted by": "Ada Okafor", "Notes for reviewer": "Check whether the 2027 call is open yet",
}
for h, req, _, _ in COLUMNS:
    v = example.get(h)
    if v in (None, ""):
        continue
    ins.cell(r, 2, f"{h} *" if req else h).font = Font(name=ARIAL, bold=req, color=INK)
    c = ins.cell(r, 3, v); c.font = Font(name=ARIAL, color=INK)
    if isinstance(v, date):
        c.number_format = "dd mmm yyyy"; c.alignment = Alignment(horizontal="left")
    r += 1

# ---------------- Lists (hidden, dropdown sources) ----------------
lists = wb.create_sheet("Lists")
for i, v in enumerate(TYPES, 1): lists.cell(i, 1, v)
for i, v in enumerate(DISCIPLINES, 1): lists.cell(i, 2, v)
lists.cell(1, 3, "Yes")
lists.sheet_state = "hidden"

# ---------------- Opportunities (the sheet that is imported) ----------------
ws = wb.create_sheet("Opportunities", 1)
ws.freeze_panes = "B2"
ws.row_dimensions[1].height = 34
for col, (h, req, width, help_) in enumerate(COLUMNS, 1):
    c = ws.cell(1, col, f"{h} *" if req else h)
    c.font = Font(name=ARIAL, bold=True, color="FFFFFF" if req else INK)
    c.fill = PatternFill("solid", fgColor=NAVY if req else GREY)
    c.alignment = Alignment(wrap_text=True, vertical="center")
    c.border = Border(bottom=thin, right=thin)
    c.comment = Comment(("Compulsory. " if req else "Optional. ") + help_, "BioMatch")
    ws.column_dimensions[get_column_letter(col)].width = width
    for row in range(2, ROWS + 2):
        cell = ws.cell(row, col)
        cell.font = Font(name=ARIAL, color=INK)
        if h == "Deadline":
            cell.number_format = "dd mmm yyyy"
        if h in ("Eligibility", "Description", "Notes for reviewer"):
            cell.alignment = Alignment(wrap_text=True, vertical="top")

col_of = {h: get_column_letter(i) for i, (h, *_) in enumerate(COLUMNS, 1)}
rng = lambda h: f"{col_of[h]}2:{col_of[h]}{ROWS + 1}"

def add(dv, *headers):
    for h in headers:
        dv.add(rng(h))
    ws.add_data_validation(dv)

add(DataValidation(type="list", formula1=f"=Lists!$A$1:$A${len(TYPES)}", allow_blank=True, showErrorMessage=True,
                   errorTitle="Opportunity type", error="Pick a type from the list."), "Opportunity type")
add(DataValidation(type="list", formula1=f"=Lists!$B$1:$B${len(DISCIPLINES)}", allow_blank=True, showErrorMessage=True,
                   errorTitle="Discipline", error="Pick a discipline from the list."), "Discipline 1", "Discipline 2", "Discipline 3")
add(DataValidation(type="list", formula1="=Lists!$C$1", allow_blank=True, showErrorMessage=True,
                   errorTitle="Career stage", error="Choose Yes, or leave blank."), *STAGES)
add(DataValidation(type="date", operator="greaterThan", formula1="DATE(2025,1,1)", allow_blank=True, showErrorMessage=True,
                   errorTitle="Deadline", error="Type the deadline as a date, e.g. 31/03/2027."), "Deadline")
u = col_of["Official URL"]
add(DataValidation(type="custom", formula1=f'=OR(LEFT({u}2,8)="https://",LEFT({u}2,7)="http://")', allow_blank=True,
                   showErrorMessage=True, errorTitle="Official URL", error="The link must start with https:// (or http://)."), "Official URL")
add(DataValidation(type="textLength", operator="between", formula1="3", formula2="300", allow_blank=True,
                   showErrorMessage=True, errorTitle="Title", error="Titles must be 3 to 300 characters."), "Title")

ws.auto_filter.ref = f"A1:{get_column_letter(len(COLUMNS))}1"
wb.active = 1  # open on the Opportunities sheet
wb.properties.creator = "Afribiolink Scientific Limited"
wb.properties.title = "BioMatch opportunity template"
OUT.parent.mkdir(parents=True, exist_ok=True)
wb.save(OUT)
print(f"wrote {OUT.relative_to(ROOT)} with {len(COLUMNS)} columns")
print("COLUMNS=" + json.dumps([[h, req] for h, req, *_ in COLUMNS]))
