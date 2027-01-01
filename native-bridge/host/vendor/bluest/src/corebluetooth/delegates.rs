use objc2::rc::Retained;
use objc2::{define_class, msg_send, AnyThread, DefinedClass, Message};
use objc2_core_bluetooth::{
    CBCentralManager, CBCentralManagerDelegate, CBCharacteristic, CBConnectionEvent, CBDescriptor, CBL2CAPChannel,
    CBManagerState, CBPeripheral, CBPeripheralDelegate, CBService,
};
use objc2_foundation::{NSArray, NSDictionary, NSError, NSNumber, NSObject, NSObjectProtocol, NSString};
use tracing::{debug, warn};

use super::dispatch::Dispatched;
use super::DeviceId;
use crate::error::ErrorKind;
use crate::{AdvertisementData, BluetoothUuidExt, ConnectionEvent, Uuid};

#[derive(Clone)]
pub enum CentralEvent {
    Connect {
        peripheral: Dispatched<CBPeripheral>,
    },
    Disconnect {
        peripheral: Dispatched<CBPeripheral>,
        error: Option<Retained<NSError>>,
    },
    ConnectFailed {
        peripheral: Dispatched<CBPeripheral>,
        error: Option<Retained<NSError>>,
    },
    ConnectionEvent {
        peripheral: Dispatched<CBPeripheral>,
        event: ConnectionEvent,
    },
    Discovered {
        peripheral: Dispatched<CBPeripheral>,
        adv_data: AdvertisementData,
        rssi: i16,
    },
    StateChanged,
}

impl std::fmt::Debug for CentralEvent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Connect { peripheral } => f.debug_struct("Connect").field("peripheral", peripheral).finish(),
            Self::Disconnect { peripheral, error } => f
                .debug_struct("Disconnect")
                .field("peripheral", peripheral)
                .field("error", error)
                .finish(),
            Self::ConnectFailed { peripheral, error } => f
                .debug_struct("ConnectFailed")
                .field("peripheral", peripheral)
                .field("error", error)
                .finish(),
            Self::ConnectionEvent { peripheral, event } => f
                .debug_struct("ConnectionEvent")
                .field("peripheral", peripheral)
                .field("event", event)
                .finish(),
            Self::Discovered { peripheral, rssi, .. } => f
                .debug_struct("Discovered")
                .field("peripheral", peripheral)
                .field("rssi", rssi)
                .finish(),
            Self::StateChanged => write!(f, "StateChanged"),
        }
    }
}

#[derive(Debug, Clone)]
pub enum PeripheralEvent {
    Connected,
    Disconnected {
        error: Option<Retained<NSError>>,
    },
    DiscoveredServices {
        error: Option<Retained<NSError>>,
    },
    DiscoveredIncludedServices {
        service: Dispatched<CBService>,
        error: Option<Retained<NSError>>,
    },
    DiscoveredCharacteristics {
        service: Dispatched<CBService>,
        error: Option<Retained<NSError>>,
    },
    DiscoveredDescriptors {
        characteristic: Dispatched<CBCharacteristic>,
        error: Option<Retained<NSError>>,
    },
    CharacteristicValueUpdate {
        characteristic: Dispatched<CBCharacteristic>,
        data: Vec<u8>,
        error: Option<Retained<NSError>>,
    },
    DescriptorValueUpdate {
        descriptor: Dispatched<CBDescriptor>,
        error: Option<Retained<NSError>>,
    },
    CharacteristicValueWrite {
        characteristic: Dispatched<CBCharacteristic>,
        error: Option<Retained<NSError>>,
    },
    DescriptorValueWrite {
        descriptor: Dispatched<CBDescriptor>,
        error: Option<Retained<NSError>>,
    },
    ReadyToWrite,
    NotificationStateUpdate {
        characteristic: Dispatched<CBCharacteristic>,
        error: Option<Retained<NSError>>,
    },
    ReadRssi {
        rssi: i16,
        error: Option<Retained<NSError>>,
    },
    NameUpdate,
    ServicesChanged {
        invalidated_services: Vec<Dispatched<CBService>>,
    },
    #[allow(unused)]
    L2CAPChannelOpened {
        channel: Dispatched<CBL2CAPChannel>,
        error: Option<Retained<NSError>>,
    },
}

// VELES PATCH (see VELES-PATCH.md): `on_state` is told of each state callback, `true` for powered-on; `on_end` of each
// disconnect and failed-connect callback, with the error kind of a failed connect; `on_connect` of each connected callback. All run on the CoreBluetooth queue
// and must not call `bluest`.
pub(crate) struct Observers {
    pub on_state: Option<Box<dyn Fn(bool) + Send + Sync>>,
    pub on_end: Option<Box<dyn Fn(DeviceId, Option<ErrorKind>) + Send + Sync>>,
    pub on_connect: Option<Box<dyn Fn(DeviceId) + Send + Sync>>,
}

impl std::fmt::Debug for Observers {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Observers")
            .field("on_state", &self.on_state.is_some())
            .field("on_end", &self.on_end.is_some())
            .field("on_connect", &self.on_connect.is_some())
            .finish()
    }
}

impl Observers {
    // VELES PATCH (see VELES-PATCH.md): the identifier as `DeviceImpl::id` builds it, read on the queue.
    fn end(&self, peripheral: &CBPeripheral, failure: Option<ErrorKind>) {
        if let Some(on_end) = &self.on_end {
            on_end(Self::id(peripheral), failure);
        }
    }

    fn connect(&self, peripheral: &CBPeripheral) {
        if let Some(on_connect) = &self.on_connect {
            on_connect(Self::id(peripheral));
        }
    }

    fn id(peripheral: &CBPeripheral) -> DeviceId {
        let identifier = unsafe { peripheral.identifier() };
        DeviceId(Uuid::from_bluetooth_bytes(&identifier.as_bytes()[..]))
    }
}

#[derive(Debug)]
pub(crate) struct CentralDelegateIvars {
    pub sender: async_broadcast::Sender<CentralEvent>,
    _receiver: async_broadcast::InactiveReceiver<CentralEvent>,
    // VELES PATCH (see VELES-PATCH.md)
    observers: Observers,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[ivars = CentralDelegateIvars]
    #[derive(Debug, PartialEq, Eq, Hash)]
    pub(crate) struct CentralDelegate;

    unsafe impl NSObjectProtocol for CentralDelegate {}

    unsafe impl CBCentralManagerDelegate for CentralDelegate {
        #[unsafe(method(centralManagerDidUpdateState:))]
        fn did_update_state(&self, central: &CBCentralManager) {
            // VELES PATCH (see VELES-PATCH.md): the state that this callback reports, ahead of the
            // lossy broadcast.
            if let Some(on_state) = &self.ivars().observers.on_state {
                on_state(unsafe { central.state() } == CBManagerState::PoweredOn);
            }
            let _ = self.ivars().sender.try_broadcast(CentralEvent::StateChanged);
        }

        #[unsafe(method(centralManager:didConnectPeripheral:))]
        fn did_connect_peripheral(&self, _central: &CBCentralManager, peripheral: &CBPeripheral) {
            // VELES PATCH (see VELES-PATCH.md): ahead of every broadcast.
            self.ivars().observers.connect(peripheral);
            let sender = &self.ivars().sender;
            unsafe {
                if let Some(delegate) = peripheral
                    .delegate()
                    .and_then(|d| d.downcast::<PeripheralDelegate>().ok())
                {
                    let _res = delegate.sender().try_broadcast(PeripheralEvent::Connected);
                }
                let event = CentralEvent::Connect {
                    peripheral: Dispatched::retain(peripheral),
                };
                debug!("CentralDelegate received {:?}", event);
                let _ = sender.try_broadcast(event);
            }
        }

        #[unsafe(method(centralManager:didDisconnectPeripheral:error:))]
        fn did_disconnect_peripheral_error(
            &self,
            _central: &CBCentralManager,
            peripheral: &CBPeripheral,
            error: Option<&NSError>,
        ) {
            // VELES PATCH (see VELES-PATCH.md): ahead of every broadcast.
            self.ivars().observers.end(peripheral, None);
            unsafe {
                let sender = &self.ivars().sender;
                if let Some(delegate) = peripheral
                    .delegate()
                    .and_then(|d| d.downcast::<PeripheralDelegate>().ok())
                {
                    let _res = delegate.sender().try_broadcast(PeripheralEvent::Disconnected {
                        error: error.map(|e| e.retain()),
                    });
                }
                let event = CentralEvent::Disconnect {
                    peripheral: Dispatched::retain(peripheral),
                    error: error.map(|e| e.retain()),
                };
                debug!("CentralDelegate received {:?}", event);
                let _res = sender.try_broadcast(event);
            }
        }

        #[unsafe(method(centralManager:didDiscoverPeripheral:advertisementData:RSSI:))]
        fn did_discover_peripheral(
            &self,
            _central: &CBCentralManager,
            peripheral: &CBPeripheral,
            adv_data: &NSDictionary<NSString>,
            rssi: &NSNumber,
        ) {
            let sender = &self.ivars().sender;
            let rssi: i16 = rssi.shortValue();
            let event = CentralEvent::Discovered {
                peripheral: unsafe { Dispatched::retain(peripheral) },
                adv_data: AdvertisementData::from_nsdictionary(adv_data),
                rssi,
            };
            debug!("CentralDelegate received {:?}", event);
            let _res = sender.try_broadcast(event);
        }

        #[unsafe(method(centralManager:connectionEventDidOccur:forPeripheral:))]
        fn on_connection_event(
            &self,
            _central: &CBCentralManager,
            event: CBConnectionEvent,
            peripheral: &CBPeripheral,
        ) {
            debug!("CentralDelegate received {:?}", event);

            let sender = &self.ivars().sender;
            let event = if event == CBConnectionEvent::PeerConnected {
                Some(ConnectionEvent::Connected)
            } else if event == CBConnectionEvent::PeerDisconnected {
                Some(ConnectionEvent::Disconnected)
            } else {
                None
            };

            if let Some(event) = event {
                let event = CentralEvent::ConnectionEvent {
                    peripheral: unsafe { Dispatched::retain(peripheral) },
                    event,
                };
                let _res = sender.try_broadcast(event);
            } else {
                warn!("Unrecognized connection event received");
            }
        }

        #[unsafe(method(centralManager:didFailToConnectPeripheral:error:))]
        fn did_fail_to_connect(&self, _central: &CBCentralManager, peripheral: &CBPeripheral, error: Option<&NSError>) {
            // VELES PATCH (see VELES-PATCH.md): ahead of the broadcast.
            let failure = error.map(|e| crate::Error::from_nserror(e.retain()).kind());
            self.ivars().observers.end(peripheral, failure);
            let _ = self.ivars().sender.try_broadcast(CentralEvent::ConnectFailed {
                peripheral: unsafe { Dispatched::retain(peripheral) },
                error: error.map(|e| e.retain()),
            });
        }
    }
);

impl CentralDelegate {
    pub fn new(observers: Observers) -> Retained<Self> {
        let (mut sender, receiver) = async_broadcast::broadcast::<CentralEvent>(16);
        sender.set_overflow(true);
        let receiver = receiver.deactivate();

        let ivars = CentralDelegateIvars {
            sender,
            _receiver: receiver,
            // VELES PATCH (see VELES-PATCH.md)
            observers,
        };
        let this = CentralDelegate::alloc().set_ivars(ivars);
        unsafe { msg_send![super(this), init] }
    }

    pub fn sender(&self) -> async_broadcast::Sender<CentralEvent> {
        self.ivars().sender.clone()
    }
}

#[derive(Debug)]
pub(crate) struct PeripheralDelegateIvars {
    pub sender: async_broadcast::Sender<PeripheralEvent>,
    _receiver: async_broadcast::InactiveReceiver<PeripheralEvent>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[ivars = PeripheralDelegateIvars]
    #[derive(Debug, PartialEq, Eq, Hash)]
    pub(crate) struct PeripheralDelegate;

    unsafe impl NSObjectProtocol for PeripheralDelegate {}

    unsafe impl CBPeripheralDelegate for PeripheralDelegate {
        #[unsafe(method(peripheral:didUpdateValueForCharacteristic:error:))]
        fn did_update_value_for_characteristic_error(
            &self,
            _peripheral: &CBPeripheral,
            characteristic: &CBCharacteristic,
            error: Option<&NSError>,
        ) {
            unsafe {
                let sender = &self.ivars().sender;
                let data = characteristic
                    .value()
                    .map(|x| x.as_bytes_unchecked().to_vec())
                    .unwrap_or_default();
                let event = PeripheralEvent::CharacteristicValueUpdate {
                    characteristic: Dispatched::retain(characteristic),
                    data,
                    error: error.map(|e| e.retain()),
                };
                debug!("PeripheralDelegate received {:?}", event);
                let _res = sender.try_broadcast(event);
            }
        }

        #[unsafe(method(peripheral:didDiscoverServices:))]
        fn did_discover_services(&self, _peripheral: &CBPeripheral, error: Option<&NSError>) {
            let _ = self.ivars().sender.try_broadcast(PeripheralEvent::DiscoveredServices {
                error: error.map(|e| e.retain()),
            });
        }

        #[unsafe(method(peripheral:didDiscoverIncludedServicesForService:error:))]
        fn did_discover_included_services(
            &self,
            _peripheral: &CBPeripheral,
            service: &CBService,
            error: Option<&NSError>,
        ) {
            let _ = self
                .ivars()
                .sender
                .try_broadcast(PeripheralEvent::DiscoveredIncludedServices {
                    service: unsafe { Dispatched::retain(service) },
                    error: error.map(|e| e.retain()),
                });
        }

        #[unsafe(method(peripheralDidUpdateName:))]
        fn did_update_name(&self, _peripheral: &CBPeripheral) {
            let _ = self.ivars().sender.try_broadcast(PeripheralEvent::NameUpdate);
        }

        #[unsafe(method(peripheral:didModifyServices:))]
        fn did_modify_services(&self, _peripheral: &CBPeripheral, invalidated_services: &NSArray<CBService>) {
            let invalidated_services = invalidated_services
                .iter()
                .map(|x| unsafe { Dispatched::new(x) })
                .collect();

            let _ = self
                .ivars()
                .sender
                .try_broadcast(PeripheralEvent::ServicesChanged { invalidated_services });
        }

        #[unsafe(method(peripheralDidUpdateRSSI:error:))]
        fn did_update_rssi(&self, _peripheral: &CBPeripheral, _error: Option<&NSError>) {}

        #[unsafe(method(peripheral:didReadRSSI:error:))]
        fn did_read_rssi(&self, _peripheral: &CBPeripheral, rssi: &NSNumber, error: Option<&NSError>) {
            let _ = self.ivars().sender.try_broadcast(PeripheralEvent::ReadRssi {
                rssi: rssi.shortValue(),
                error: error.map(|e| e.retain()),
            });
        }

        #[unsafe(method(peripheral:didDiscoverCharacteristicsForService:error:))]
        fn did_discover_characteristics_for_service(
            &self,
            _peripheral: &CBPeripheral,
            service: &CBService,
            error: Option<&NSError>,
        ) {
            let _ = self
                .ivars()
                .sender
                .try_broadcast(PeripheralEvent::DiscoveredCharacteristics {
                    service: unsafe { Dispatched::retain(service) },
                    error: error.map(|e| e.retain()),
                });
        }

        #[unsafe(method(peripheral:didWriteValueForCharacteristic:error:))]
        fn did_write_value_for_characteristic(
            &self,
            _peripheral: &CBPeripheral,
            characteristic: &CBCharacteristic,
            error: Option<&NSError>,
        ) {
            let _ = self
                .ivars()
                .sender
                .try_broadcast(PeripheralEvent::CharacteristicValueWrite {
                    characteristic: unsafe { Dispatched::retain(characteristic) },
                    error: error.map(|e| e.retain()),
                });
        }

        #[unsafe(method(peripheral:didUpdateNotificationStateForCharacteristic:error:))]
        fn did_update_notification_state_for_characteristic(
            &self,
            _peripheral: &CBPeripheral,
            characteristic: &CBCharacteristic,
            error: Option<&NSError>,
        ) {
            let _ = self
                .ivars()
                .sender
                .try_broadcast(PeripheralEvent::NotificationStateUpdate {
                    characteristic: unsafe { Dispatched::retain(characteristic) },
                    error: error.map(|e| e.retain()),
                });
        }

        #[unsafe(method(peripheral:didDiscoverDescriptorsForCharacteristic:error:))]
        fn did_discover_descriptors_for_characteristic(
            &self,
            _peripheral: &CBPeripheral,
            characteristic: &CBCharacteristic,
            error: Option<&NSError>,
        ) {
            let _ = self
                .ivars()
                .sender
                .try_broadcast(PeripheralEvent::DiscoveredDescriptors {
                    characteristic: unsafe { Dispatched::retain(characteristic) },
                    error: error.map(|e| e.retain()),
                });
        }

        #[unsafe(method(peripheral:didUpdateValueForDescriptor:error:))]
        fn did_update_value_for_descriptor(
            &self,
            _peripheral: &CBPeripheral,
            descriptor: &CBDescriptor,
            error: Option<&NSError>,
        ) {
            let _ = self
                .ivars()
                .sender
                .try_broadcast(PeripheralEvent::DescriptorValueUpdate {
                    descriptor: unsafe { Dispatched::retain(descriptor) },
                    error: error.map(|e| e.retain()),
                });
        }

        #[unsafe(method(peripheral:didWriteValueForDescriptor:error:))]
        fn did_write_value_for_descriptor(
            &self,
            _peripheral: &CBPeripheral,
            descriptor: &CBDescriptor,
            error: Option<&NSError>,
        ) {
            let _ = self
                .ivars()
                .sender
                .try_broadcast(PeripheralEvent::DescriptorValueWrite {
                    descriptor: unsafe { Dispatched::retain(descriptor) },
                    error: error.map(|e| e.retain()),
                });
        }

        #[unsafe(method(peripheralIsReadyToSendWriteWithoutResponse:))]
        fn is_ready_to_write_without_response(&self, _peripheral: &CBPeripheral) {
            let _ = self.ivars().sender.try_broadcast(PeripheralEvent::ReadyToWrite);
        }

        #[unsafe(method(peripheral:didOpenL2CAPChannel:error:))]
        fn did_open_l2cap_channel(
            &self,
            _peripheral: &CBPeripheral,
            channel: Option<&CBL2CAPChannel>,
            error: Option<&NSError>,
        ) {
            if let Some(channel) = channel {
                let _ = self.ivars().sender.try_broadcast(PeripheralEvent::L2CAPChannelOpened {
                    channel: unsafe { Dispatched::retain(channel) },
                    error: error.map(|e| e.retain()),
                });
            }
        }
    }
);

impl PeripheralDelegate {
    pub fn new() -> Retained<Self> {
        let (mut sender, receiver) = async_broadcast::broadcast::<PeripheralEvent>(16);
        sender.set_overflow(true);
        let receiver = receiver.deactivate();
        let ivars = PeripheralDelegateIvars {
            sender,
            _receiver: receiver,
        };
        let this = PeripheralDelegate::alloc().set_ivars(ivars);
        unsafe { msg_send![super(this), init] }
    }

    pub fn sender(&self) -> async_broadcast::Sender<PeripheralEvent> {
        self.ivars().sender.clone()
    }
}
