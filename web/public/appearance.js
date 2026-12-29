(() => {
  const system = matchMedia('(prefers-color-scheme: dark)')
  function apply() {
    let mode
    try { mode = localStorage.getItem('appearance') } catch {}
    const dark = mode === 'dark' || (mode !== 'light' && system.matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name="theme-color"]').content = dark ? '#161513' : '#F8F5EE'
  }
  apply()
  system.addEventListener('change', apply)
  window.addEventListener('storage', apply)
  window.addEventListener('appearance', apply)
})()
