// Both the App Router shell and the standalone HTTP 404 parse this before the body.
export const appearanceStorageKey = "merqloom-appearance"
export const restoreAppearance = `try{var a=localStorage.getItem('${appearanceStorageKey}');if(a==='dark'||a==='light')document.documentElement.dataset.appearance=a}catch{}`
