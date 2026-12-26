## ADDED Requirements

### Requirement: Only one connector tab owns the bridge
At most one connector page of a Chrome profile MUST own the Native Bridge, also after Chrome stopped and restarted the extension's service worker. Any other
connector page MUST NOT start a bridge and MUST say that the connector is open in another tab. When the owner's page is gone, the next connector page that opens MUST become the owner.

#### Scenario: Second tab
- **WHEN** a connector page owns the bridge and the user opens a second one
- **THEN** the owner's tab comes to the front, the second page says that the existing tab was focused, and no second bridge starts

#### Scenario: Worker was restarted and the browser has no Web Locks
- **WHEN** ownership is decided by the worker alone, the worker was restarted after the owner had received its grant, and a second page asks for the bridge while the owner lives
- **THEN** the worker refuses the second page

#### Scenario: Owner is gone
- **WHEN** the owner's tab was closed and the user opens a connector page
- **THEN** this page becomes the owner and starts the bridge

### Requirement: A second connector tab leads to the first one
A connector page that is not the owner MUST ask Chrome to bring the owner's tab, and the window that holds this tab now, to the front. This MUST also work after the service worker was
restarted. The page MUST say that the existing tab was focused only when Chrome confirmed it; else it MUST tell the user to use the existing tab.

#### Scenario: Worker was restarted
- **WHEN** Chrome stopped the service worker after the first page took the bridge, and the user opens a second page
- **THEN** the owner's tab comes to the front, the second page says that the existing tab was focused, and no second bridge starts

#### Scenario: Owner was moved to another window
- **WHEN** the user moved the owner's tab to another window and then opens a second page
- **THEN** the window that holds the owner's tab now comes to the front with that tab active

#### Scenario: Chrome does not confirm the focus
- **WHEN** a second page opens and Chrome refuses to focus the owner's tab, or the worker does not answer
- **THEN** the second page tells the user to use the existing tab, does not say that it was focused, and starts no bridge
