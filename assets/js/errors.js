/* One dynamic error screen for the whole site.
   Use: showError(403) or showError("offline") inside any element with class "nf". */
(()=>{
const E={
  400:["Bad request","The link or request isn't valid."],
  401:["Login needed","Log in to continue."],
  403:["Access denied","You don't have permission to open this page."],
  404:["Page not found","The page you are looking for doesn't exist or has moved."],
  408:["Request timed out","It took too long. Please try again.",1],
  429:["Too many tries","Wait a little, then try again.",1],
  500:["Something went wrong","There is a problem on our side. Please try again.",1],
  502:["Bad gateway","The server sent an invalid reply. Please try again.",1],
  503:["Service unavailable","ZeroLog is temporarily down. Please try again soon.",1],
  offline:["No connection","Check your internet and try again.",1]
};
window.showError=(code,box=document.querySelector(".nf"))=>{
  const k=Object.hasOwn(E,code)?code:404,[title,text,retry]=E[k];
  box.querySelector("b").textContent=k==="offline"?"Offline":k;
  box.querySelector("h1").textContent=title;
  box.querySelector("p").textContent=text;
  const a=box.querySelector("a");
  a.textContent=retry?"Try again":"Go to home";
  a.href=retry?"":"/app";
  a.onclick=retry?e=>{e.preventDefault();location.reload()}:null;
  document.title=(k==="offline"?"":k+": ")+title;
};
})();
