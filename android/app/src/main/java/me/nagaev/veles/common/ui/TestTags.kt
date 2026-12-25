package me.nagaev.veles.common.ui

import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.permissions.services.PermissionType

object TestTags {
    const val SHARING_CARD = "sharing_card"
    const val NOTIFICATION_LISTENER_STATUS = "notification_listener_status"
    const val TEST_INPUT = "test_input"
    const val TEST_SEND_BUTTON = "test_send_button"
    const val TEST_RESULT = "test_result"
    const val TEST_RESULT_OTP = "test_result_otp"
    const val TEST_RESULT_REDACTION_HINT = "test_result_redaction_hint"
    const val TEST_RESULT_RECEIVED_TEXT = "test_result_received_text"
    const val TEST_LOG_RAW_CONTENT_SWITCH = "test_log_raw_content_switch"
    const val SENSITIVE_CARD = "sensitive_card"
    const val SENSITIVE_STATUS = "sensitive_status"
    const val SENSITIVE_ENABLE_BUTTON = "sensitive_enable_button"
    const val SENSITIVE_PAIRING_GUIDE = "sensitive_pairing_guide"
    const val SENSITIVE_ADB_GUIDE = "sensitive_adb_guide"
    const val SENSITIVE_VERIFY_BUTTON = "sensitive_verify_button"
    const val SENSITIVE_FALLBACKS_TOGGLE = "sensitive_fallbacks_toggle"
    const val SENSITIVE_OPEN_SETTINGS = "sensitive_open_settings"
    const val SENSITIVE_ENHANCED_SETTINGS = "sensitive_enhanced_settings"
    const val SENSITIVE_ADB_COPY = "sensitive_adb_copy"
    const val SENSITIVE_FORCE_STOP_BUTTON = "sensitive_force_stop_button"
    val PERMISSION_STATUS = { state: PermissionType -> "permission_status_$state" }
    const val AUTO_COPY_OTP_SWITCH = "auto_copy_otp_switch"

    const val BANK_CONFIG_EXPORT_BUTTON = "bank_config_export_button"
    const val BANK_CONFIG_IMPORT_BUTTON = "bank_config_import_button"
    const val BANK_CONFIG_EXPORT_DIALOG = "bank_config_export_dialog"
    const val BANK_CONFIG_IMPORT_DIALOG = "bank_config_import_dialog"
    const val BANK_CONFIG_IMPORT_REJECTED_DIALOG = "bank_config_import_rejected_dialog"
    const val BANK_CONFIG_IMPORT_REJECTED_LIST = "bank_config_import_rejected_list"
    const val BANK_CONFIG_IMPORT_CONFIRM = "bank_config_import_confirm"
    const val BANK_CONFIG_IMPORT_CANCEL = "bank_config_import_cancel"
    const val BANK_CONFIG_EXPORT_CONFIRM = "bank_config_export_confirm"
    const val BOTTOM_NAV_BAR = "bottom_nav_bar"
    val BOTTOM_NAV_ITEM = { route: String -> "bottom_nav_item_$route" }
    const val BANK_CONFIG_ADD_FAB = "bank_config_add_fab"
    const val CONNECTIONS_SCREEN = "connections_screen"
    const val CONNECTIONS_BACK = "connections_back"
    const val CONNECTIONS_SWITCH = "connections_switch"
    const val CONNECTIONS_STATUS = "connections_status"
    const val CONNECTIONS_FIX = "connections_fix"
    const val CONNECTIONS_PAIR = "connections_pair"
    const val CONNECTIONS_CODE = "connections_code"
    const val CONNECTIONS_COUNTDOWN = "connections_countdown"
    const val CONNECTIONS_PAIR_CANCEL = "connections_pair_cancel"
    const val CONNECTIONS_PAIR_RESULT = "connections_pair_result"
    const val CONNECTIONS_DETAILS = "connections_details"
    const val CONNECTIONS_REMOVE = "connections_remove"
    const val CONNECTIONS_CONFIRM = "connections_confirm"
    const val CONNECTIONS_CONFIRM_CANCEL = "connections_confirm_cancel"
    const val CONNECTIONS_RESET = "connections_reset"
    const val CONNECTIONS_NOTICE = "connections_notice"
    const val CONNECTIONS_REFUSED = "connections_refused"
    val CONNECTIONS_DEVICE = { id: String -> "connections_device_$id" }
    val CONNECTIONS_POLICY = { policy: DeliveryPolicy -> "connections_policy_$policy" }
}
