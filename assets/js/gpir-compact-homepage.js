/* Preserve native anchor destinations when legacy resources are collapsed. */
(function(){
  "use strict";
  var resources=document.getElementById("gpir-existing-content");
  function reveal(hash){
    if(!hash||hash==="#")return;
    var id;try{id=decodeURIComponent(hash.slice(1));}catch(e){return;}
    var target=document.getElementById(id);
    if(!target)return;
    for(var p=target.parentElement;p;p=p.parentElement)if(p.tagName==="DETAILS")p.open=true;
  }
  document.addEventListener("click",function(e){
    var a=e.target.closest("a[href]");if(!a)return;
    var u;try{u=new URL(a.href,location.href);}catch(err){return;}
    if(u.origin===location.origin&&u.pathname===location.pathname)reveal(u.hash);
  },true);
  window.addEventListener("hashchange",function(){reveal(location.hash);});
  reveal(location.hash);
  var panel=document.getElementById("gpir-country-selection"),map=document.getElementById("world-map-canvas");
  if(!panel||!map)return;
  // Reuse the approved menu as the authority for published dashboard destinations.
  var aliases={"UAE":"United Arab Emirates"};
  function choose(marker){
    var name=(marker.getAttribute("aria-label")||"").split(" — ")[0];
    if(!name)return;
    var country=Array.from(document.querySelectorAll("#main-nav [data-gpir-country]")).find(function(n){return n.getAttribute("data-gpir-country")===(aliases[name]||name);});
    var routes=country?Array.from(country.querySelectorAll("a[href]")):[];
    if(!routes.length&&marker.tagName==="A")routes=[marker];
    panel.replaceChildren();
    var close=document.createElement("button");close.type="button";close.textContent="×";close.setAttribute("aria-label","Close country selection");close.addEventListener("click",function(){panel.hidden=true;marker.focus();});panel.append(close);
    var title=document.createElement("strong");title.textContent=aliases[name]||name;panel.append(title);
    var p=document.createElement("p");p.textContent=routes.length?"Available GPIR country intelligence. Existing reader access rules apply.":"No published country dashboard is linked yet.";panel.append(p);
    routes.forEach(function(route){var a=document.createElement("a");a.href=route.getAttribute("href");var strong=route.querySelector("strong");a.textContent=(strong?strong.textContent:"Open Country Dashboard")+" →";panel.append(a);});
    panel.hidden=false;
  }
  map.addEventListener("click",function(e){var marker=e.target.closest(".wm-marker");if(!marker)return;e.preventDefault();choose(marker);});
})();
