import os
from pathlib import Path
import sys
if os.getenv('ISLAND_HEADLESS_TEST')!='1' or os.getenv('GSETTINGS_BACKEND')!='keyfile':
    raise SystemExit('Only for the isolated test session')
sys.path.insert(0, str(Path(__file__).resolve().parent.parent/'extension'))
from task_store import execute
for title,priority,minutes,needs,owner,source,reference in [
    ('Reproduce double billing','high',15,[],'Codex','Bug','284'),
    ('Fix duplicate invoices','high',40,[1],'Claude','Bug','284'),
    ('Verify invoice totals','medium',20,[2],'Codex','TZ','042'),
    ('Update the PDF template','medium',30,[],'Gemini','Trello','128'),
    ('Export a sample invoice','low',10,[3,4],'Claude','Trello','131'),
]:
    execute('add',dict(title=title,priority=priority,minutes=minutes,needs=needs,owner=owner,
                       source=source,reference=reference,brief='Check the sample invoice and PDF totals.'))
