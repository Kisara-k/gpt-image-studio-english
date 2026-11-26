// Keep the static grid when the user prefers reduced motion.
(() => {
  const theme = new URLSearchParams(location.search).get('theme')
  if (theme) document.documentElement.dataset.theme = theme
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const b = document.body
  const track = document.querySelector('.slides')
  const count = track.children.length
  // Append a clone of the first slide so the loop can advance and reset without a visible jump.
  track.appendChild(track.children[0].cloneNode(true)).setAttribute('aria-hidden', 'true')
  b.classList.add('js')
  let i = 0
  const go = (n, animate) => {
    i = n
    b.classList.toggle('jump', !animate)
    b.style.setProperty('--i', String(i))
    b.dataset.i = String(i % count)
    void track.offsetWidth
    b.classList.remove('jump')
  }
  track.addEventListener('transitionend', () => {
    if (i >= count) go(0, false)
  })
  setInterval(() => {
    // A background tab may miss transitionend. Reset to the first page from the clone on visibility change.
    if (i >= count) go(0, false)
    go(i + 1, true)
  }, 3200)
})()
