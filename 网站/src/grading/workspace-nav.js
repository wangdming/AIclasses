const navToggle=document.getElementById('nav-toggle'),navBackdrop=document.getElementById('nav-backdrop'),appShell=document.querySelector('.app-shell');
function closeWorkspaceNavigation(){appShell?.classList.remove('nav-open');navToggle?.setAttribute('aria-expanded','false');}
if(navToggle&&appShell)navToggle.addEventListener('click',()=>{const open=appShell.classList.toggle('nav-open');navToggle.setAttribute('aria-expanded',String(open));});
navBackdrop?.addEventListener('click',closeWorkspaceNavigation);
document.querySelectorAll('.app-nav a').forEach(link=>link.addEventListener('click',closeWorkspaceNavigation));
