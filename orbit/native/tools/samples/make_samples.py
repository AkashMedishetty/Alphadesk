#!/usr/bin/env python3
"""Sample documents for testing the Documents app (docs/OFFICE.md).

    pip install python-docx python-pptx xlsxwriter reportlab pillow
    python3 tools/samples/make_samples.py            # writes next to this script

Writes: run-of-show.pdf (3 pages), event-budget.xlsx (two sheets, formulas with cached values,
number formats, a frozen header), guest-list.csv, venue-brief.docx (headings, lists, a table, a
picture, a page break), client-pitch.pptx (4 slides, notes), notes.txt.
"""
import os
from datetime import date

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
VIOLET, BLUE, WARM, INK = (42, 13, 110), (37, 99, 235), (244, 241, 235), (26, 16, 51)


def picture(path, w=1200, h=675):
    """A flat illustration in the brand palette: capsules and dots (not the logo)."""
    im = Image.new("RGB", (w, h), WARM)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((120, 250, 760, 430), radius=90, fill=VIOLET)
    d.ellipse((620, 280, 740, 400), fill=WARM)
    d.ellipse((660, 320, 700, 360), fill=BLUE)
    for i, x in enumerate((860, 960, 1060)):
        d.ellipse((x, 470 - i * 40, x + 60, 530 - i * 40), fill=BLUE)
    d.line((120, 560, 1080, 560), fill=INK, width=10)
    im.save(path)


def pdf(path):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    ss = getSampleStyleSheet()
    doc = SimpleDocTemplate(path, pagesize=A4, title="Run of show — Mehta–Kapoor Sangeet")
    s = [Paragraph("Run of show", ss["Title"]), Paragraph("Mehta–Kapoor Wedding · Sangeet · 17 December", ss["Heading3"]), Spacer(1, 12)]
    s.append(Paragraph("This is the working run of show for the sangeet night. Times are cue times; the stage manager calls each cue on channel 2. "
                       "Guest shuttles leave the hotel lobby every 20 minutes from 18:30.", ss["BodyText"]))
    rows = [["Time", "Cue", "Owner"], ["18:30", "Doors and welcome drinks", "Front desk"], ["19:15", "Family performances (8 slots)", "Stage"],
            ["20:30", "DJ set and open dance floor", "DJ Kabir"], ["21:45", "Dinner service", "Spice Route"], ["23:30", "Late-night snacks and guest shuttles", "Transport"]]
    t = Table(rows, colWidths=[60, 260, 120])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#2A0D6E")), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                           ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CCCCCC")), ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold")]))
    s += [Spacer(1, 12), t, PageBreak()]
    s.append(Paragraph("Stage and sound", ss["Heading1"]))
    for i in range(6):
        s.append(Paragraph(f"Cue {i + 1:02d}: the stage manager confirms mics, playback and lights with the sound desk before the family performance slot. "
                           "Each family gets six minutes including walk-on. The florist resets the mandap florals during the DJ set.", ss["BodyText"]))
        s.append(Spacer(1, 6))
    s.append(PageBreak())
    s.append(Paragraph("Contacts", ss["Heading1"]))
    for name, role in [("Rose & Petal Florists", "Mandap florals"), ("Spice Route", "Catering, 320 covers"), ("DJ Kabir", "Music"), ("Lumen", "Lights")]:
        s.append(Paragraph(f"<b>{name}</b> — {role}", ss["BodyText"]))
    s.append(Spacer(1, 12))
    s.append(Paragraph("Shuttle plan: the last shuttle leaves at 00:30. Search for the word shuttle to test search.", ss["BodyText"]))
    doc.build(s)


def xlsx(path):
    import xlsxwriter

    wb = xlsxwriter.Workbook(path)
    bold = wb.add_format({"bold": True, "bg_color": "#EAE6DD"})
    inr = wb.add_format({"num_format": "[$₹-4009]#,##0"})
    inr_b = wb.add_format({"num_format": "[$₹-4009]#,##0", "bold": True})
    pct = wb.add_format({"num_format": "0.0%"})
    dt = wb.add_format({"num_format": "d mmm yyyy"})
    ws = wb.add_worksheet("Budget")
    ws.freeze_panes(1, 1)
    ws.set_column(0, 0, 28)
    ws.set_column(1, 4, 14)
    ws.write_row(0, 0, ["Line item", "Budget", "Actual", "Variance", "Share"], bold)
    items = [("Venue", 450000, 465000), ("Catering (320 covers)", 640000, 612000), ("Florals and decor", 280000, 301500),
             ("Sound and lights", 160000, 150000), ("DJ", 90000, 90000), ("Guest shuttles", 75000, 81200), ("Photography", 120000, 118000)]
    for i, (name, b, a) in enumerate(items, start=1):
        r = i + 1
        ws.write(i, 0, name)
        ws.write_number(i, 1, b, inr)
        ws.write_number(i, 2, a, inr)
        ws.write_formula(i, 3, f"=C{r}-B{r}", inr, a - b)
        ws.write_formula(i, 4, f"=C{r}/C$10", pct, a / sum(x[2] for x in items))
    tb, ta = sum(x[1] for x in items), sum(x[2] for x in items)
    ws.write(9, 0, "Total", bold)
    ws.write_formula(9, 1, "=SUM(B2:B8)", inr_b, tb)
    ws.write_formula(9, 2, "=SUM(C2:C8)", inr_b, ta)
    ws.write_formula(9, 3, "=C10-B10", inr_b, ta - tb)
    ws.write(11, 0, "Average line (actual)")
    ws.write_formula(11, 2, "=AVERAGE(C2:C8)", inr, ta / len(items))
    ws.write(12, 0, "Updated")
    ws.write_datetime(12, 1, __import__("datetime").datetime(2026, 12, 17), dt)
    ws2 = wb.add_worksheet("Payments")
    ws2.set_column(0, 0, 24)
    ws2.set_column(1, 3, 14)
    ws2.write_row(0, 0, ["Vendor", "Due", "Amount", "Paid"], bold)
    pays = [("Rose & Petal Florists", date(2026, 12, 10), 150000, True), ("Spice Route", date(2026, 12, 15), 306000, True),
            ("Lumen", date(2026, 12, 20), 75000, False), ("DJ Kabir", date(2026, 12, 18), 45000, False)]
    for i, (v, d, amt, paid) in enumerate(pays, start=1):
        ws2.write(i, 0, v)
        ws2.write_datetime(i, 1, __import__("datetime").datetime(d.year, d.month, d.day), dt)
        ws2.write_number(i, 2, amt, inr)
        ws2.write_boolean(i, 3, paid)
    ws2.write(6, 0, "Outstanding", bold)
    ws2.write_formula(6, 2, "=SUM(C4:C5)", inr_b, 120000)
    ws2.write(7, 0, "Budget total (from Budget)")
    ws2.write_formula(7, 2, "=Budget!B10", inr, tb)
    wb.close()


def csv(path):
    rows = [["Name", "Side", "Table", "Shuttle", "Dietary"], ["Ananya Mehta", "Bride", 1, "18:30", "Vegetarian"], ["Rohan Kapoor", "Groom", 1, "18:30", ""],
            ["Neha K", "Guest", 4, "19:10", "Jain"], ["Dev Shah", "Guest", 6, "19:30", "Vegan, no nuts"], ["\"Raj\" Iyer", "Guest", 6, "19:30", ""]]
    with open(path, "w", encoding="utf-8", newline="") as f:
        import csv as c
        c.writer(f).writerows(rows)


def docx(path, img):
    from docx import Document
    from docx.enum.text import WD_BREAK
    from docx.shared import Inches, Pt, RGBColor

    d = Document()
    d.core_properties.title = "Venue brief — Taj Falaknuma"
    d.add_heading("Venue brief", 0)
    p = d.add_paragraph("Prepared for the ")
    p.add_run("Mehta–Kapoor").bold = True
    p.add_run(" sangeet. This brief covers access, ")
    p.add_run("power").italic = True
    p.add_run(", load-in and the ")
    r = p.add_run("non-negotiables")
    r.underline = True
    p.add_run(" from the venue team.")
    d.add_heading("Access and load-in", 1)
    d.add_paragraph("Vendors load in through the service gate on the east side. Trucks over 7 m need a permit.")
    for t in ["Load-in window 10:00–15:00", "Sound check at 16:30", "Florals reset during the DJ set"]:
        d.add_paragraph(t, style="List Bullet")
    d.add_heading("Order of the evening", 2)
    for t in ["Welcome drinks", "Family performances", "DJ set", "Dinner"]:
        d.add_paragraph(t, style="List Number")
    q = d.add_paragraph("Stage power is 63 A three-phase. ")
    rr = q.add_run("Do not run the LED wall from house power.")
    rr.font.color.rgb = RGBColor(0xC2, 0x36, 0x2F)
    rr.bold = True
    d.add_heading("Vendors on site", 2)
    t = d.add_table(rows=1, cols=3)
    t.style = "Table Grid"
    for i, h in enumerate(["Vendor", "Arrives", "Contact"]):
        t.rows[0].cells[i].paragraphs[0].add_run(h).bold = True
    for row in [("Rose & Petal Florists", "10:00", "Desk 2"), ("Spice Route", "13:00", "Kitchen"), ("Lumen", "11:30", "Stage left")]:
        cells = t.add_row().cells
        for i, v in enumerate(row):
            cells[i].text = v
    d.add_paragraph()
    d.add_paragraph("The stage layout:")
    d.add_picture(img, width=Inches(5.5))
    br = d.add_paragraph().add_run()
    br.add_break(WD_BREAK.PAGE)
    d.add_heading("Notes for the night", 1)
    small = d.add_paragraph("Small print: the venue closes the lawn at 00:30. ")
    small.runs[0].font.size = Pt(9)
    d.add_paragraph("Quiet hours start at 23:00 for the poolside rooms.")
    d.save(path)


def pptx(path, img):
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.util import Emu, Inches, Pt

    p = Presentation()
    k = Inches(13.333) / p.slide_width
    p.slide_width, p.slide_height = Inches(13.333), Inches(7.5)
    # the default template is 4:3: widen its master and layout placeholders to the 16:9 slide
    for shapes in [p.slide_master.shapes] + [l.placeholders for l in p.slide_layouts]:
        for ph in shapes:
            if ph._element.spPr.xfrm is not None:   # own geometry only (not inherited)
                l, t, w, h = ph.left, ph.top, ph.width, ph.height
                ph.left, ph.top, ph.width, ph.height = int(l * k), t, int(w * k), h
    s = p.slides.add_slide(p.slide_layouts[0])
    s.shapes.title.text = "Sangeet 2026"
    s.placeholders[1].text = "Client pitch · PurpleHat Events"
    s.notes_slide.notes_text_frame.text = "Open with the venue walkthrough. Keep it under two minutes."
    s = p.slides.add_slide(p.slide_layouts[1])
    s.shapes.title.text = "What the evening feels like"
    tf = s.placeholders[1].text_frame
    tf.text = "Eight family performances, one stage"
    for t, lvl in [("Six minutes each, including walk-on", 1), ("DJ set opens the dance floor", 0), ("Dinner for 320 under the stars", 0)]:
        para = tf.add_paragraph()
        para.text, para.level = t, lvl
    s.notes_slide.notes_text_frame.text = "Mention the rehearsal on the 16th."
    s = p.slides.add_slide(p.slide_layouts[5])
    s.shapes.title.text = "The stage"
    s.shapes.add_picture(img, Inches(0.8), Inches(1.6), width=Inches(7.2))
    box = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(8.4), Inches(1.8), Inches(4.2), Inches(1.4))
    box.fill.solid()
    box.fill.fore_color.rgb = RGBColor(0x2A, 0x0D, 0x6E)
    box.line.fill.background()
    box.text_frame.text = "63 A three-phase"
    box.text_frame.paragraphs[0].runs[0].font.size = Pt(24)
    dot = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(8.4), Inches(3.6), Inches(0.6), Inches(0.6))
    dot.fill.solid()
    dot.fill.fore_color.rgb = RGBColor(0x25, 0x63, 0xEB)
    dot.line.fill.background()
    tb = s.shapes.add_textbox(Inches(9.2), Inches(3.55), Inches(3.8), Inches(0.8))
    tb.text_frame.text = "LED wall on its own feed"
    tb.text_frame.paragraphs[0].runs[0].font.size = Pt(20)
    s = p.slides.add_slide(p.slide_layouts[5])
    s.shapes.title.text = "Budget at a glance"
    rows, cols = 4, 3
    tbl = s.shapes.add_table(rows, cols, Inches(1), Inches(1.8), Inches(11), Inches(3)).table
    data = [["Line", "Budget", "Actual"], ["Venue", "₹4,50,000", "₹4,65,000"], ["Catering", "₹6,40,000", "₹6,12,000"], ["Florals", "₹2,80,000", "₹3,01,500"]]
    for r in range(rows):
        for c in range(cols):
            tbl.cell(r, c).text = data[r][c]
    s.notes_slide.notes_text_frame.text = "Variance is within 3 percent overall."
    p.save(path)


if __name__ == "__main__":
    img = os.path.join(HERE, "stage.png")
    picture(img)
    pdf(os.path.join(HERE, "run-of-show.pdf"))
    xlsx(os.path.join(HERE, "event-budget.xlsx"))
    csv(os.path.join(HERE, "guest-list.csv"))
    docx(os.path.join(HERE, "venue-brief.docx"), img)
    pptx(os.path.join(HERE, "client-pitch.pptx"), img)
    with open(os.path.join(HERE, "notes.txt"), "w") as f:
        f.write("Sangeet checklist\n\n- Confirm shuttle times with the hotel\n- Print 320 place cards\n- Send run of show v4 to Lumen\n")
    print("ok")
