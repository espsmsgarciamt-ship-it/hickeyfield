"""Turns the web page in ../remote.py into the app's screen: python3 make_page.py OUTPUT"""
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from remote import PAGE  # noqa: E402

start = PAGE.index("async function call(path,body){")
end = PAGE.index("function note(")
page = PAGE[:start] + """const waiting={}; let last=0;
function call(path,body){return new Promise((ok,no)=>{waiting[++last]=[ok,no];Phone.call(last,path,JSON.stringify(body||{}))})}
function reply(id,good,d){const w=waiting[id];delete waiting[id];if(good)w[0](d);else w[1](Error(d.message))}
""" + PAGE[end:]


def swap(old, new):
    global page
    assert page.count(old) == 1, old
    page = page.replace(old, new)


swap('<div id="inputs" hidden>', '<button id="cert" hidden>Choose certificate file (.p12)</button>\n<div id="inputs" hidden>')
swap("  $('retry').hidden=", "  $('cert').hidden=d.status!=='certificate';\n  $('retry').hidden=")
swap("poll();setInterval", "$('cert').onclick=()=>Phone.pickCertificate();\npoll();setInterval")
Path(sys.argv[1]).write_text(page, encoding="utf-8")
