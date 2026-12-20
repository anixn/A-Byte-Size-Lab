---
title: "Geospatial Intelligence for Climate Policy (GICP)"
layout: "main"
date: 2026-12-17
weight: 10
---

<style>
  body:has(.gicp-hero) { --main-width: 960px; --g-accent: #b45309; --g-soft: rgba(180, 83, 9, 0.10); }
  body.dark:has(.gicp-hero) { --g-accent: #fbbf24; --g-soft: rgba(251, 191, 36, 0.14); }

  .gicp-hero {
    overflow: hidden;
    margin-bottom: 1.5rem;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--entry);
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.08);
  }
  .gicp-hero img { display: block; width: 100%; height: auto; margin: 0; }

  .gicp-note {
    margin: 1.25rem 0 1.75rem;
    padding: 0.9rem 1.1rem;
    border: 1px solid var(--border);
    border-left: 4px solid var(--g-accent);
    border-radius: 10px;
    background: var(--entry);
    line-height: 1.6;
  }
  .post-content .gicp-note a { color: var(--g-accent); }

  .post-content .gicp-btns { display: flex; flex-wrap: wrap; gap: 0.6rem; margin: 1.25rem 0 1.5rem; }
  .post-content a.gicp-btn {
    display: inline-block;
    padding: 0.5rem 0.95rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--entry);
    color: var(--primary);
    font-size: 0.86rem;
    font-weight: 600;
    text-decoration: none;
    box-shadow: none;
    transition: border-color 0.15s, color 0.15s, transform 0.15s;
  }
  .post-content a.gicp-btn:hover { border-color: var(--g-accent); color: var(--g-accent); transform: translateY(-1px); }
  .post-content a.gicp-btn.is-primary { border-color: var(--g-accent); background: var(--g-accent); color: #fff; }
  .post-content a.gicp-btn.is-primary:hover { opacity: 0.92; color: #fff; }
  body.dark .post-content a.gicp-btn.is-primary,
  body.dark .post-content a.gicp-btn.is-primary:hover { color: #052e2b; }

  /* Section headings */
  .post-content h2 {
    margin-top: 2.4rem;
    padding-bottom: 0.4rem;
    border-bottom: 2px solid var(--g-soft);
    font-size: 1.4rem;
  }
  .post-content h3 { margin-top: 1.6rem; font-size: 1.1rem; color: var(--g-accent); }

  /* Key facts */
  .gicp-facts {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.75rem;
    margin: 0 0 1.25rem;
  }
  .gicp-fact {
    padding: 0.85rem 1rem;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--entry);
  }
  .gicp-fact .k {
    display: block;
    margin-bottom: 0.2rem;
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--g-accent);
  }
  .gicp-fact b { display: block; font-size: 0.95rem; line-height: 1.4; color: var(--primary); }
  .gicp-fact small { display: block; margin-top: 0.1rem; font-size: 0.78rem; color: var(--secondary); }

  /* Cards */
  .gicp-grid { display: grid; gap: 0.75rem; margin: 1rem 0 1.25rem; }
  .gicp-grid.cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .gicp-grid.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gicp-card {
    padding: 0.9rem 1rem;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--entry);
  }
  .gicp-card h4 { margin: 0 0 0.3rem; font-size: 0.98rem; color: var(--primary); }
  .gicp-card p { margin: 0; font-size: 0.86rem; line-height: 1.55; color: var(--secondary); }
  .gicp-card .k {
    display: block;
    margin-bottom: 0.25rem;
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--g-accent);
  }
  .gicp-card .aff { display: block; margin-top: 0.15rem; font-size: 0.82rem; color: var(--secondary); }
  .gicp-person b { display: block; font-size: 0.94rem; color: var(--primary); }

  /* Tables */
  .post-content table {
    display: table;
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
  }
  .post-content table th,
  .post-content table td { padding: 0.55rem 0.75rem; border: 1px solid var(--border); vertical-align: top; }
  .post-content table th { background: var(--entry); text-align: left; }
  .post-content table tbody tr:nth-child(even) { background: rgba(127, 127, 127, 0.05); }
  .post-content table td:first-child { white-space: nowrap; }

  /* Approved registrations */
  .gicp-approved {
    margin: 1.25rem 0 1.5rem;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--entry);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.05);
  }
  .gicp-approved-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 1rem 1.15rem;
    border-bottom: 1px solid var(--border);
    background: var(--g-soft);
  }
  .gicp-approved-head h3 { margin: 0 0 0.15rem; font-size: 1.08rem; color: var(--primary); }
  .gicp-approved-head p { margin: 0; font-size: 0.82rem; color: var(--secondary); }
  .gicp-approved input {
    width: 250px;
    max-width: 100%;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--theme, transparent);
    color: var(--primary);
    font-size: 0.85rem;
  }
  .gicp-table-wrap { max-height: 420px; overflow: auto; }
  .gicp-approved table { display: table; width: 100%; border-collapse: collapse; font-size: 0.86rem; margin: 0; }
  .gicp-approved th,
  .gicp-approved td { padding: 0.5rem 1.15rem; border: 0; border-bottom: 1px solid var(--border); text-align: left; white-space: normal; }
  .gicp-approved thead th {
    position: sticky;
    top: 0;
    background: var(--entry);
    font-size: 0.68rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--secondary);
  }
  .gicp-approved tbody tr:nth-child(even) { background: rgba(127, 127, 127, 0.06); }
  .gicp-approved tbody tr:hover { background: var(--g-soft); }
  .gicp-approved tbody tr:last-child td { border-bottom: 0; }
  .gicp-approved .num { width: 2.5rem; color: var(--secondary); }
  .gicp-approved .empty { padding: 1rem 1.15rem; color: var(--secondary); }

  /* Participant profile chart */
  .gicp-figure {
    margin: 0;
    padding: 0.85rem;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: #fff;
    text-align: center;
  }
  .gicp-figure img { display: block; width: 100%; height: auto; margin: 0 auto; }
  .gicp-figure figcaption {
    margin-top: 0.6rem;
    font-size: 0.78rem;
    line-height: 1.5;
    color: #555;
  }
  .gicp-chart { margin: 1rem 0 1.5rem; }
  .gicp-chart img { max-width: 100%; }

  /* Sponsors */
  .gicp-logos {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    margin: 0.75rem 0 1rem;
    padding: 1.1rem 1.25rem;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--entry);
  }
  .gicp-logo-chip {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0.55rem 0.9rem;
    border-radius: 10px;
    background: #fff;
    box-shadow: 0 1px 5px rgba(0, 0, 0, 0.08);
  }
  body.dark .gicp-logo-chip { background: #f3f4f6; }
  .gicp-logos img { height: 52px; width: auto; margin: 0; }

  /* Footer */
  .gicp-footer {
    margin: 2.5rem 0 1rem;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: linear-gradient(135deg, var(--g-soft), transparent 60%), var(--entry);
  }
  .gicp-footer-main {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.4rem 1.5rem;
  }
  .gicp-footer .k {
    display: block;
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--g-accent);
  }
  .gicp-footer h3 {
    margin: 0.2rem 0 0.3rem;
    padding: 0;
    border: 0;
    font-size: 1.25rem;
    color: var(--primary);
  }
  .gicp-footer p {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.6;
    color: var(--secondary);
  }
  .gicp-footer .gicp-btns { margin: 0; }
  .gicp-footer-bottom {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.4rem 1rem;
    padding: 0.75rem 1.5rem;
    border-top: 1px solid var(--border);
    font-size: 0.78rem;
    color: var(--secondary);
  }
  .gicp-materials { margin-top: 1rem; }

  /* Downloads */
  .gicp-downloads {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.75rem;
    margin: 1rem 0 1.25rem;
  }
  .post-content a.gicp-download {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.85rem 1rem;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--entry);
    color: var(--primary);
    text-decoration: none;
    box-shadow: none;
    transition: border-color 0.15s, transform 0.15s, box-shadow 0.15s;
  }
  .post-content a.gicp-download:hover {
    border-color: var(--g-accent);
    transform: translateY(-1px);
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.07);
  }
  .gicp-download-icon {
    flex: 0 0 36px;
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border-radius: 10px;
    background: var(--g-soft);
    color: var(--g-accent);
    font-size: 1rem;
    font-weight: 700;
  }
  .gicp-download b { display: block; font-size: 0.9rem; line-height: 1.35; color: var(--primary); }
  .gicp-download small { display: block; margin-top: 0.1rem; font-size: 0.78rem; line-height: 1.4; color: var(--secondary); }

  @media (max-width: 760px) {
    .gicp-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .gicp-grid.cols-3, .gicp-grid.cols-2 { grid-template-columns: 1fr; }
    .gicp-downloads { grid-template-columns: 1fr; }
  }
  @media (max-width: 520px) {
    .gicp-facts { grid-template-columns: 1fr; }
    .post-content table { display: block; overflow-x: auto; }
    .gicp-approved th, .gicp-approved td { padding: 0.45rem 0.65rem; }
  }
</style>

<div class="gicp-hero">
  <img src="./Banner.png" alt="GICP workshop banner: Geospatial Intelligence for Climate Policy — GIS Solutions for Hydrological Extremes &amp; Energy Infrastructure, 09–10 January 2027, PDEU Campus, Gandhinagar, Gujarat">
</div>

<div class="gicp-note">
  <strong>Registration approval status:</strong> 37 participants are approved. Check your name in the <a href="#approved-registrations">approved participant list</a> below to confirm your registration.
</div>

## At a glance

<div class="gicp-facts">
  <div class="gicp-fact"><span class="k">Dates</span><b>09 – 10 January 2027</b><small>Saturday &amp; Sunday</small></div>
  <div class="gicp-fact"><span class="k">Time</span><b>09:30 – 16:30 IST</b><small>Two full days</small></div>
  <div class="gicp-fact"><span class="k">Venue</span><b>PDEU, Gandhinagar</b><small>Gujarat 382426</small></div>
  <div class="gicp-fact"><span class="k">Eligibility</span><b>UG, PG &amp; PhD students</b><small>Engineering &amp; Science</small></div>
  <div class="gicp-fact"><span class="k">Registration</span><b>₹295</b><small>₹250 + 18% GST</small></div>
  <div class="gicp-fact"><span class="k">Seats</span><b>Limited</b><small>First-come, first-served</small></div>
</div>

<div class="gicp-btns">
  <a class="gicp-btn is-primary" href="./GICP_Poster.png">Open poster &amp; QR code</a>
  <a class="gicp-btn" href="./GICP_Schedule.pdf">Programme schedule</a>
  <a class="gicp-btn" href="#approved-registrations">Approved list</a>
</div>

## Overview

**Geospatial Intelligence for Climate Policy (GICP) — GIS Solutions for Hydrological Extremes & Energy Infrastructure** is a two-day national workshop on geospatial data analytics, hydrological extremes, GeoAI and climate-resilient energy planning. It combines four lectures with two hands-on labs in QGIS, R and Google Earth Engine, with datasets drawn from Indian and open international sources.

Gujarat's climate is marked by erratic monsoon rainfall, prolonged dry spells and extreme rainfall events, while rapid urbanisation, agricultural demand and renewable-energy expansion increase pressure on water and infrastructure. At the same time, high-resolution observations from ISRO, Copernicus and UAV platforms are more available than ever — but the skills to turn those data into policy-ready spatial decisions are scarce. GICP bridges research, GIS analytics and climate policy by training participants in reproducible geospatial workflows using open-source tools.

### Registration

- **Fee:** ₹295 (₹250 + 18% GST)
- Includes registration kit and certificate
- E-certificate on successful completion
- Limited seats · first-come, first-served

## Focus areas

<div class="gicp-grid cols-3">
  <div class="gicp-card">
    <h4>Climate &amp; Water</h4>
    <p>Drought and flood intelligence using remote sensing and GIS: drought indicators, flood mapping, water availability indices and climate scenarios.</p>
  </div>
  <div class="gicp-card">
    <h4>Geospatial Analytics</h4>
    <p>Spatial modelling and machine learning for decision support: GeoAI forecasting, hydroclimatic prediction, early warning and risk assessment.</p>
  </div>
  <div class="gicp-card">
    <h4>Energy Systems</h4>
    <p>Climate-resilient infrastructure and renewable siting: GIS-based multi-criteria decision analysis, EV charging site selection and renewable integration.</p>
  </div>
</div>

## Skills and outcomes

<div class="gicp-grid cols-2">
  <div class="gicp-card"><h4>Open-source GIS and remote sensing</h4><p>Gain hands-on experience with QGIS, R and Google Earth Engine.</p></div>
  <div class="gicp-card"><h4>UAV and climate data processing</h4><p>Learn to process drone data and analyse real-world climate datasets.</p></div>
  <div class="gicp-card"><h4>Decision-support models</h4><p>Develop actionable spatial decision-support models for policy.</p></div>
  <div class="gicp-card"><h4>Guided tool practice</h4><p>Work with R, QGIS, Google Earth Engine, GAMS and MATLAB/Simulink through guided labs and a troubleshooting clinic.</p></div>
</div>

## Programme schedule

### Day One — Saturday, 9 January 2027

| Time          | Session                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 08:45 – 09:30 | Registration & kit distribution — delegate check-in, workshop material and schedule                                                               |
| 09:30 – 10:00 | Inaugural ceremony — lamp lighting, welcome address, GUJCOST remarks                                                                              |
| 10:00 – 11:15 | **Lecture I:** Geospatial Data & Remote Sensing — satellite and UAV observation; Sentinel, Copernicus and ISRO platforms; preprocessing workflows |
| 11:15 – 11:30 | High tea                                                                                                                                          |
| 11:30 – 13:00 | **Lecture II:** Hydrological Extremes & Climate Scenarios — drought indicators, flood mapping, water availability indices, climate model outputs  |
| 13:00 – 14:00 | Lunch break                                                                                                                                       |
| 14:00 – 15:30 | **Workshop I:** QGIS & R for Drought and Flood Mapping — hands-on lab; real-world datasets; reproducible spatial analysis                         |
| 15:30 – 16:00 | High tea                                                                                                                                          |
| 16:00 – 16:30 | Lab clinic & Day One close — troubleshooting and open Q&A with resource persons                                                                   |

### Day Two — Sunday, 10 January 2027

| Time          | Session                                                                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 09:30 – 10:45 | **Lecture III:** GeoAI & Machine Learning for Forecasting — statistical and ML models; hydroclimatic prediction; early warning and risk assessment          |
| 10:45 – 11:00 | High tea                                                                                                                                                    |
| 11:00 – 12:15 | **Lecture IV:** Spatial Decisions for Energy Infrastructure — GIS-based multi-criteria decision analysis; EV charging site selection; renewable integration |
| 12:15 – 13:15 | Lunch break                                                                                                                                                 |
| 13:15 – 15:30 | **Workshop II:** Earth Engine & MCDA for Resilient Siting — hands-on lab; land cover and flood layers; suitability modelling; policy-ready outputs          |
| 15:30 – 16:00 | High tea                                                                                                                                                    |
| 16:00 – 16:30 | Valedictory & certificate distribution — participant feedback, closing remarks, e-certificates                                                              |

## Approved registrations

<div class="gicp-approved" id="gicp-approved">
  <div class="gicp-approved-head">
    <div>
      <h3>Approved participants</h3>
      <p id="gicp-approved-count">Loading list…</p>
    </div>
    <input id="gicp-approved-search" type="search" placeholder="Search name, stream or city…" aria-label="Search approved participants">
  </div>
  <div class="gicp-table-wrap">
    <table>
      <thead><tr><th class="num">#</th><th>Name</th><th>Stream</th><th>Institute</th><th>City</th></tr></thead>
      <tbody id="gicp-approved-body">
        <tr><td colspan="5" class="empty">Loading approved registrations…</td></tr>
      </tbody>
    </table>
  </div>
</div>
<noscript><p>Please view the <a href="./approved.csv">approved participant list (CSV)</a>.</p></noscript>

<script>
(function () {
  var box = document.getElementById('gicp-approved');
  if (!box) return;
  var body = document.getElementById('gicp-approved-body');
  var count = document.getElementById('gicp-approved-count');
  var search = document.getElementById('gicp-approved-search');

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function parseCSV(text) {
    var rows = [], row = [], cur = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++; } else { q = false; }
        } else { cur += ch; }
      } else if (ch === '"') { q = true; }
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.some(function (c) { return c.trim() !== ''; })) rows.push(row);
        row = [];
      } else { cur += ch; }
    }
    if (cur !== '' || row.length) {
      row.push(cur);
      if (row.some(function (c) { return c.trim() !== ''; })) rows.push(row);
    }
    return rows;
  }

  fetch('./approved.csv')
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
    .then(function (text) {
      var rows = parseCSV(text);
      if (rows.length) rows.shift();
      var people = rows.map(function (r) {
        return {
          name: (r[0] || '').trim(),
          stream: (r[1] || '').trim(),
          institute: (r[2] || '').trim(),
          city: (r[3] || '').trim()
        };
      }).filter(function (p) { return p.name; });

      function render() {
        var term = (search.value || '').trim().toLowerCase();
        var shown = people.filter(function (p) {
          return !term || (p.name + ' ' + p.stream + ' ' + p.institute + ' ' + p.city).toLowerCase().indexOf(term) !== -1;
        });
        count.textContent = shown.length + ' of ' + people.length + ' approved participants';
        if (!shown.length) {
          body.innerHTML = '<tr><td colspan="5" class="empty">No matching participant found.</td></tr>';
          return;
        }
        body.innerHTML = shown.map(function (p, i) {
          return '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(p.name) + '</td><td>' + esc(p.stream) + '</td><td>' + esc(p.institute) + '</td><td>' + esc(p.city) + '</td></tr>';
        }).join('');
      }

      search.addEventListener('input', render);
      render();
    })
    .catch(function () {
      count.textContent = 'Could not load the list.';
      body.innerHTML = '<tr><td colspan="5" class="empty">Please open the <a href="./approved.csv">approved participant list (CSV)</a>.</td></tr>';
    });
})();
</script>

## Participant profile

<figure class="gicp-figure gicp-chart">
  <img src="./participant-profile.png" alt="Participant profile for 37 approved registrations: stream mix of 30 B.Tech (81.1%), 4 Ph.D (10.8%) and 3 Others (8.1%); topic demand of climate change, drought and flood analysis 91.9%, technical skills for projects, internships and careers 78.4%, geospatial applications in engineering 75.7%, hands-on GIS and remote sensing 73.0%, drone and UAV data processing 67.6%, machine learning and spatial data analysis 64.9%">
</figure>

## Workshops

<div class="gicp-grid cols-2">
  <div class="gicp-card">
    <span class="k">Workshop 1</span>
    <h4>From Pixels to Maps</h4>
  </div>
  <div class="gicp-card">
    <span class="k">Workshop 2</span>
    <h4>From Climate Data to Decisions</h4>
  </div>
</div>

<div class="gicp-note gicp-materials">
  <strong>Workshop materials:</strong> Workshop material will be made available after the workshop is over.
</div>

## Resource persons

<div class="gicp-grid cols-2">
  <div class="gicp-card gicp-person"><b>Dr. Sandeep Kumar Pandey</b><span class="aff">GIDM</span></div>
  <div class="gicp-card gicp-person"><b>Dr. Akshaya Jain</b><span class="aff">Spacyn Technologies Pvt. Ltd.</span></div>
  <div class="gicp-card gicp-person"><b>Mr. Ashish Chaurasia</b><span class="aff">LGEOM Pvt. Ltd.</span></div>
  <div class="gicp-card gicp-person"><b>Dr. Ankit Deshmukh</b><span class="aff">PDEU</span></div>
</div>

## Workshop coordinators

<div class="gicp-grid cols-2">
  <div class="gicp-card gicp-person"><b>Dr. Ankit Deshmukh</b><span class="aff">Civil Engineering, School of Technology (SoT)</span></div>
  <div class="gicp-card gicp-person"><b>Dr. Shreekant Varshney</b><span class="aff">Mathematics, School of Technology (SoT)</span></div>
  <div class="gicp-card gicp-person"><b>Dr. Kaibalya Prasad Panda</b><span class="aff">Electrical Engineering, School of Energy Technology (SoET)</span></div>
  <div class="gicp-card gicp-person"><b>Dr. Anurag Kumar Srivastava</b><span class="aff">Public Policy, School of Liberal Studies (SLS)</span></div>
</div>

**Contact the organisers:** [ankit.deshmukh@sot.pdpu.ac.in](mailto:ankit.deshmukh@sot.pdpu.ac.in) · +91 96305 21359
Pandit Deendayal Energy University, Gandhinagar, Gujarat 382426

## Downloads

<div class="gicp-downloads">
  <a class="gicp-download" href="./GICP_Schedule.pdf">
    <span class="gicp-download-icon" aria-hidden="true">↓</span>
    <span><b>Programme schedule</b><small>Two-day timetable</small></span>
  </a>
  <a class="gicp-download" href="./GICP_Poster.png">
    <span class="gicp-download-icon" aria-hidden="true">↓</span>
    <span><b>Workshop poster</b><small>Includes registration QR code</small></span>
  </a>
  <a class="gicp-download" href="./approved.csv">
    <span class="gicp-download-icon" aria-hidden="true">↓</span>
    <span><b>Approved participant list</b><small>37 approved students</small></span>
  </a>
</div>

## Supported by

<div class="gicp-logos">
  <span class="gicp-logo-chip"><img src="./GUJCOST_logo.png" alt="Gujarat Council on Science and Technology (GUJCOST)" height="52"></span>
  <span class="gicp-logo-chip"><img src="./DST_logo.png" alt="Department of Science and Technology, Government of Gujarat" height="52"></span>
  <span class="gicp-logo-chip"><img src="./PDEU_logo.png" alt="Pandit Deendayal Energy University (PDEU)" height="52"></span>
</div>

Sponsored by the **Gujarat Council on Science and Technology (GUJCOST)** and the **Department of Science and Technology (DST), Government of Gujarat**, and hosted at **Pandit Deendayal Energy University (PDEU), Gandhinagar**.

<footer class="gicp-footer">
  <div class="gicp-footer-main">
    <div>
      <span class="k">Geospatial Intelligence for Climate Policy</span>
      <h3>See you at PDEU, Gandhinagar</h3>
      <p>09–10 January 2027 · 09:30–16:30 IST · Pandit Deendayal Energy University</p>
    </div>
    <div class="gicp-btns">
      <a class="gicp-btn is-primary" href="mailto:ankit.deshmukh@sot.pdpu.ac.in">Contact organisers</a>
      <a class="gicp-btn" href="/activities/teaching/">← Back to Teaching</a>
    </div>
  </div>
  <div class="gicp-footer-bottom">
    <span>Sponsored by GUJCOST &amp; DST, Government of Gujarat</span>
    <span>Hosted at PDEU, Gandhinagar</span>
  </div>
</footer>
